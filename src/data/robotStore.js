// robotStore.js — one independent store PER ROBOT, each talking to its own robot over the robot's HTTP API
// (src/services/api_endpoints.js → AtharRobotAPI, ESP32-S3 at http://192.168.4.1 by default).
//
// • A robot is "offline" (status = offline, battery = null → shown as "--") until its API answers.
// • Once connected, we read GET /api/telemetry every POLL_MS: battery %, state, voltage/current, distance, artifacts.
// • Manual drive: POST /api/manual (D-pad on the Robots page, hold a button to move)
// • Commands:  Pause → E_STOP · Play → RESUME · Send to Charging → RETURN_CHARGE   (POST /api/command)
// • Robots never affect each other: each one has its own URL, state and map marker.
//
// POSITION: /api/telemetry has no x/y or heading, so the map marker is an ESTIMATE:
//   • on the line  → moves along the route at the real motor speed; the IR array shifts it left / right of the line
//   • off the line / manual drive → dead reckoning from the left / right motor speeds (drifts with time)
//   • at an artifact or on the dock → snaps to that known point, which cancels the drift
// Leaving the path is NOT a guess: it is reported when all 5 IR sensors stop seeing the line during a tour.
// If the firmware later sends `progress` (0 = dock … 1 = end of track), or `x` / `y` (map units) and `heading`
// (degrees clockwise, 0 = map right), the exact value is used automatically.
import AtharRobotAPI from "../services/api_endpoints";
import { ROUTE, ROBOTS, STOPS, MAX_SPEED } from "./robotsData";

// every speed sent to the robot is kept within ±MAX_SPEED
const capSpeed = (v) => Math.max(-MAX_SPEED, Math.min(MAX_SPEED, Math.round(Number(v) || 0)));

const POLL_MS = 400; // telemetry refresh while connected
const RECONNECT = 2000; // ms between attempts while the robot is not answering
const OFFLINE_AFTER = 3; // failed polls in a row before the robot is shown as Offline
const CRAWL = 0.02; // track covered per second at MAX_SPEED (fraction of the track) — tune to the real robot
const DEADMAN = 600; // ms the robot keeps moving after the last manual command
const LOST_AFTER = 800; // ms without seeing the line before "left the path" is reported
const OFF_TRACK = 60; // map units away from the route that count as off the path (manual drive / exact x,y)
const LATERAL = 9; // map units per IR sensor step, exaggerated so a small drift is visible
const TRAIL_POINTS = 400; // how much of the travelled path stays drawn

// ─── Track geometry (turns "progress" into an x/y point and back) ───
const pts = ROUTE;
const cum = [0];
for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
export const LENGTH = cum[cum.length - 1];
const UNITS_PER_PWM = (CRAWL * LENGTH) / MAX_SPEED; // map units per second for 1 PWM

export function pointAt(s) {
  const d = Math.max(0, Math.min(LENGTH, s));
  let i = 1;
  while (i < cum.length - 1 && cum[i] < d) i++;
  const t = (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
  const a = pts[i - 1], b = pts[i];
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

// nearest point of the track: p = where along it (0…1), d = how far away (map units)
function nearestOnTrack(p) {
  let best = { d: Infinity, s: 0 };
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const abx = b.x - a.x, aby = b.y - a.y;
    const len2 = abx * abx + aby * aby || 1;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / len2));
    const d = Math.hypot(p.x - (a.x + abx * t), p.y - (a.y + aby * t));
    if (d < best.d) best = { d, s: cum[i - 1] + Math.sqrt(len2) * t };
  }
  return { p: best.s / LENGTH, d: best.d };
}
const progressOf = (p) => nearestOnTrack(p).p;

// direction of the track (radians, clockwise on screen) when walking away from the dock
function trackAngle(s) {
  let i = 1;
  while (i < cum.length - 1 && cum[i] <= s) i++;
  return Math.atan2(pts[i].y - pts[i - 1].y, pts[i].x - pts[i - 1].x);
}
const STOP_P = STOPS.map(progressOf).sort((a, b) => a - b); // artifact stops in the order the robot meets them
const ANCHORS = [0, ...STOP_P]; // ANCHORS[k] = position after k artifacts

// ─── Robot state (telemetry.state) → dashboard status ───────────────
const STATE_TO_STATUS = {
  FOLLOWING: "tour",
  STOP_ARTIFACT: "tour",
  TURN_AUDIENCE: "tour",
  EXPLAINING: "tour",
  WAITING_QA: "tour",
  TURN_BACK: "tour",
  CLEAR_LINE: "tour",
  RETURN_UTURN: "returning",
  RETURNING_START: "returning",
  CHARGING: "charging",
  BATTERY_DEAD: "paused",
  E_STOP: "paused",
  MANUAL: "paused",
};
const AT_ARTIFACT = new Set(["STOP_ARTIFACT", "TURN_AUDIENCE", "EXPLAINING", "WAITING_QA"]);
const FACING_BACK = new Set(["TURN_AUDIENCE", "EXPLAINING", "WAITING_QA", "RETURN_UTURN", "RETURNING_START", "CHARGING"]);
const TRACKED = new Set(["FOLLOWING", "TURN_BACK", "CLEAR_LINE", "RETURN_UTURN", "RETURNING_START", "CHARGING", ...AT_ARTIFACT]);

const EMPTY_TELEMETRY = {
  voltage: 0, current: 0, power: 0, charging: false, connected: false,
  state: "", mode: "", powerMode: "", distanceCm: 0, artifacts: 0,
  alert: null, // null · "lost" (line not seen) · "off" (away from the route) · "blocked" (obstacle ahead)
};

function createRobotStore({ apiUrl }) {
  const api = apiUrl ? new AtharRobotAPI(apiUrl) : null;

  // live values (only meaningful while connected)
  const robot = { status: "paused", battery: null, toCharge: false };
  let telemetry = { ...EMPTY_TELEMETRY };
  let telemetrySnapshot = { ...telemetry };
  let snapshot = { status: "offline", battery: null };

  let est = 0; // estimated position along the track (0…1)
  let current = pointAt(0);
  let target = pointAt(0);
  let heading = trackAngle(0); // where the robot faces (radians, clockwise on screen)
  let shownHeading = heading;
  let shownS = 0; // position along the route being drawn (eases toward est, so it follows the corners)
  let lateral = 0;
  let backwards = false;
  let free = false; // true = not on the line → dead reckoning
  let exact = false; // true = the firmware sent x / y
  let synced = false; // first telemetry since connecting was handled
  let wheels = { l: 0, r: 0, until: 0 };
  let lastStep = performance.now();
  let localDriveAt = -Infinity;
  let driveSeq = 0;
  let turnPwm = 110, turnSec = 1.2;
  let lostSince = 0;
  let trail = []; // travelled path [{x, y}]

  const listeners = new Set();
  const frameListeners = new Set();
  const telemetryListeners = new Set();
  // full GET /api/telemetry answer (+ latency) for the robot control panel on /robots/:id
  let raw = { data: null, latency: null, at: null };
  const rawListeners = new Set();
  let started = false;
  let autoChargeSent = false;
  let pollTimer = null;
  let failures = 0;
  let lastPoll = 0;

  const publish = () => {
    const online = telemetry.connected;
    const status = online ? robot.status : "offline";
    const battery = online && robot.battery != null ? Math.round(robot.battery) : null;
    if (snapshot.status !== status || snapshot.battery !== battery) {
      snapshot = { status, battery };
      listeners.forEach((l) => l());
    }
  };
  const publishTelemetry = () => {
    if (JSON.stringify(telemetry) !== JSON.stringify(telemetrySnapshot)) {
      telemetrySnapshot = { ...telemetry };
      telemetryListeners.forEach((l) => l());
    }
  };

  async function send(command) {
    if (!api || !telemetry.connected) return false;
    try {
      await api.sendCommand(command);
      return true;
    } catch (e) {
      console.warn(`Robot command ${command} failed:`, e.message);
      return false;
    }
  }

  // PWM of each side from the telemetry. signed = use the IN1 / IN2 pins to tell forward from backward.
  function wheelsOf(data, signed) {
    const m = data.motor;
    if (!m || m.leftPwm == null || m.rightPwm == null) {
      const v = Number(data.speed);
      const pwm = Number.isFinite(v) ? Math.abs(v) : MAX_SPEED;
      return { l: pwm, r: pwm };
    }
    const side = (pwm, in1, in2, inverted) => {
      const v = Math.abs(Number(pwm) || 0);
      if (!signed) return v;
      if (!!in1 === !!in2) return 0; // coast / brake
      return (!!in1 !== !!inverted ? 1 : -1) * v;
    };
    return {
      l: side(m.leftPwm, m.leftIn1, m.leftIn2, m.invertLeft),
      r: side(m.rightPwm, m.rightIn1, m.rightIn2, m.invertRight),
    };
  }

  // dead reckoning: advance the pose with the last known wheel speeds
  function stepPose(now) {
    const dt = Math.max(0, Math.min(now, wheels.until) - lastStep) / 1000;
    lastStep = now;
    if (!free || !dt) return;
    const { l, r } = wheels;
    heading += ((l - r) / 2 / turnPwm) * (Math.PI / turnSec) * dt;
    const dist = ((l + r) / 2) * UNITS_PER_PWM * dt;
    target = {
      x: Math.max(30, Math.min(1315, target.x + Math.cos(heading) * dist)),
      y: Math.max(30, Math.min(866, target.y + Math.sin(heading) * dist)),
    };
  }

  function updatePosition(data, dt, now) {
    stepPose(now);
    const state = data.state;
    const t = data.tuning || {};
    turnPwm = Number(t.turnSpeed) || 110;
    turnSec = (Number(t.turn180Ms) || 1200) / 1000;
    const limit = Number(t.obstacleStopCm) || 20;
    const onTour = state === "FOLLOWING" || state === "RETURNING_START";
    const blocked = onTour && telemetry.distanceCm > 0 && telemetry.distanceCm < limit;
    const first = !synced;
    synced = true;
    const k = Math.max(0, Math.min(STOP_P.length, Number(data.artifacts) || 0));
    if (first) est = state === "CHARGING" ? 0 : ANCHORS[k];

    const finish = (alert) => {
      telemetry.alert = alert;
      if (first) { shownS = est * LENGTH; current = { ...target }; shownHeading = heading; trail = []; }
    };
    const offTrack = () => (nearestOnTrack(target).d > OFF_TRACK ? "off" : null);
    const isNum = (v) => v != null && v !== "" && Number.isFinite(Number(v));

    // exact position, if the firmware ever sends it
    if (isNum(data.x) && isNum(data.y)) {
      const next = { x: Number(data.x), y: Number(data.y) };
      if (isNum(data.heading)) heading = (Number(data.heading) * Math.PI) / 180;
      else if (!first && Math.hypot(next.x - target.x, next.y - target.y) > 2) heading = Math.atan2(next.y - target.y, next.x - target.x);
      exact = true;
      free = false;
      target = next;
      est = progressOf(next);
      return finish(offTrack() || (blocked ? "blocked" : null));
    }
    exact = false;

    const drivenHere = now - localDriveAt < DEADMAN; // telemetry may be one poll behind the D-pad
    if (state === "MANUAL" || drivenHere) {
      if (first) { target = pointAt(est * LENGTH); heading = trackAngle(est * LENGTH); }
      free = true;
      // driven from another device → read the motor pins instead of our own commands
      if (now - localDriveAt > 1500) wheels = { ...wheelsOf(data, true), until: now + DEADMAN };
      return finish(offTrack());
    }

    // line lost: no IR sensor sees the line while the robot should be following it
    const ir = Array.isArray(data.ir) ? data.ir.slice(0, 5).map(Number) : null;
    const seen = ir ? ir.filter((v) => v === 1).length : 1;
    if (onTour && !seen) {
      if (!lostSince) lostSince = now;
      if (first) { target = pointAt(est * LENGTH); heading = trackAngle(est * LENGTH) + (state === "RETURNING_START" ? Math.PI : 0); }
      free = true;
      wheels = { ...wheelsOf(data, false), until: now + DEADMAN };
      return finish(now - lostSince >= LOST_AFTER ? "lost" : telemetry.alert);
    }
    lostSince = 0;

    // stopped where it is (emergency stop, dead battery, unknown state) → keep the last pose
    if (!TRACKED.has(state)) {
      wheels = { l: 0, r: 0, until: 0 };
      if (first) { target = pointAt(est * LENGTH); heading = trackAngle(est * LENGTH); }
      return finish(free ? offTrack() : null);
    }

    // on the line
    if (free) { est = progressOf(target); shownS = est * LENGTH; free = false; }
    const w = wheelsOf(data, false);
    const advance = (((w.l + w.r) / 2) * UNITS_PER_PWM * dt) / LENGTH; // 0 while the motors are off
    if (isNum(data.progress)) est = Math.max(0, Math.min(1, Number(data.progress)));
    else if (state === "CHARGING") est = 0;
    else if (AT_ARTIFACT.has(state) && k > 0) est = ANCHORS[k];
    else if (state === "RETURNING_START") est = Math.max(0, est - advance);
    else if (state === "FOLLOWING" || state === "CLEAR_LINE") {
      const next = k < STOP_P.length ? STOP_P[k] - 0.01 : 1;
      est = Math.min(Math.max(est, ANCHORS[k]) + advance, next);
    }

    // it turns 180° to face the visitors, and again to continue; on the way back it faces the dock
    backwards = FACING_BACK.has(state);
    // which side of the line it is on: line under the left sensors → the robot is to the right of it
    const side = onTour && ir && seen < 5 ? ir.reduce((sum, v, i) => sum + (v === 1 ? 2 - i : 0), 0) / seen : 0;
    lateral = side * LATERAL * (backwards ? -1 : 1);
    if (first) shownS = est * LENGTH;
    followTrack();
    finish(blocked ? "blocked" : null);
  }

  // pose on the route at shownS, shifted sideways by the IR reading
  function followTrack() {
    const a = trackAngle(shownS);
    const p = pointAt(shownS);
    heading = a + (backwards ? Math.PI : 0);
    target = { x: p.x - Math.sin(a) * lateral, y: p.y + Math.cos(a) * lateral };
  }

  function handleTelemetry(data, latency) {
    raw = { data, latency, at: Date.now() };
    rawListeners.forEach((l) => l());
    const now = performance.now();
    const dt = lastPoll ? Math.min((now - lastPoll) / 1000, 2) : 0;
    lastPoll = now;

    telemetry.connected = true;
    const b = data.battery || {};
    if (b.percent != null) robot.battery = Number(b.percent);
    telemetry.voltage = Number(b.voltage) || 0;
    telemetry.current = Number(b.current) || 0;
    telemetry.power = +(telemetry.voltage * telemetry.current).toFixed(2);
    telemetry.state = data.state || "";
    telemetry.mode = data.mode || "";
    telemetry.powerMode = data.powerMode || "";
    telemetry.distanceCm = Number(data.distanceCm) || 0;
    telemetry.artifacts = Number(data.artifacts) || 0;
    telemetry.charging = data.state === "CHARGING";

    let status = STATE_TO_STATUS[data.state] || robot.status;
    if (data.mode === "MANUAL_STOP") status = "paused";
    if (data.powerMode === "CRITICAL_RETURN" && status !== "charging") status = "returning";
    robot.status = status;
    if (status === "charging") robot.toCharge = false;

    updatePosition(data, dt, now);

    // the dashboard also sends the robot to charge once the battery drops to <= 10%
    if (b.percent != null) {
      if (b.percent <= 10 && !telemetry.charging && robot.status === "tour" && !autoChargeSent) {
        autoChargeSent = true;
        robot.toCharge = true;
        send("RETURN_CHARGE");
      } else if (b.percent > 10 || telemetry.charging) {
        autoChargeSent = false;
      }
    }

    publish();
    publishTelemetry();
  }

  function goOffline() {
    telemetry = { ...EMPTY_TELEMETRY };
    raw = { data: null, latency: null, at: null };
    rawListeners.forEach((l) => l());
    robot.status = "paused";
    robot.battery = null;
    robot.toCharge = false;
    autoChargeSent = false;
    est = 0;
    lastPoll = 0;
    current = target = pointAt(0);
    heading = shownHeading = trackAngle(0);
    shownS = lateral = lostSince = 0;
    free = exact = synced = backwards = false;
    wheels = { l: 0, r: 0, until: 0 };
    localDriveAt = -Infinity;
    trail = [];
    publish();
    publishTelemetry();
  }

  // one request at a time (no overlapping polls), faster while connected
  async function poll() {
    try {
      const t0 = performance.now();
      const data = await api.getTelemetry();
      failures = 0;
      handleTelemetry(data, Math.round(performance.now() - t0));
    } catch {
      failures += 1;
      if (failures >= OFFLINE_AFTER && telemetry.connected) goOffline();
    } finally {
      pollTimer = setTimeout(poll, telemetry.connected ? POLL_MS : RECONNECT);
    }
  }

  const pose = () => ({ x: current.x, y: current.y, heading: (shownHeading * 180) / Math.PI, trail });

  function start() {
    if (started || typeof window === "undefined") return;
    started = true;
    if (!api) return; // no robot assigned to this slot yet → stays Offline
    poll();

    let last = performance.now();
    const frame = (now) => {
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      const k = Math.min(1, dt * 6);
      stepPose(now);
      if (synced && !free && !exact && TRACKED.has(telemetry.state)) {
        shownS += (est * LENGTH - shownS) * Math.min(1, dt * 3);
        followTrack();
      }
      const dx = target.x - current.x;
      const dy = target.y - current.y;
      if (Math.abs(dx) > 0.05 || Math.abs(dy) > 0.05) {
        current = { x: current.x + dx * k, y: current.y + dy * k };
      }
      const turn = Math.atan2(Math.sin(heading - shownHeading), Math.cos(heading - shownHeading)); // shortest way round
      shownHeading += turn * Math.min(1, dt * 5);
      const tip = trail[trail.length - 1];
      if (synced && (!tip || Math.hypot(tip.x - current.x, tip.y - current.y) > 5)) {
        trail = [...trail.slice(1 - TRAIL_POINTS), { x: current.x, y: current.y }];
      }
      frameListeners.forEach((f) => f(pose()));
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  return {
    subscribe(l) { start(); listeners.add(l); return () => listeners.delete(l); },
    getSnapshot: () => snapshot,
    onFrame(f) { start(); frameListeners.add(f); f(pose()); return () => frameListeners.delete(f); },
    subscribeTelemetry(l) { start(); telemetryListeners.add(l); return () => telemetryListeners.delete(l); },
    getTelemetrySnapshot: () => telemetrySnapshot,

    // Commands only reach the robot while it is connected.
    // "Send to Charging" has priority: if it was pressed and the robot was paused before reaching
    // the dock, Play continues to the dock (it does NOT go back to the tour).
    pause() { return send("E_STOP"); }, // emergency stop: motors off until RESUME / AUTO
    play() {
      const goCharge = robot.toCharge && robot.status !== "charging";
      return send(goCharge ? "RETURN_CHARGE" : "RESUME");
    },
    charge() {
      if (robot.status === "tour" || robot.status === "paused") robot.toCharge = true;
      return send("RETURN_CHARGE");
    },
    // Manual driving (D-pad). left / right = -255…255. The robot stops by itself 600 ms after the last command,
    // so the page keeps calling this every 250 ms while a button is held.
    async drive(left, right) {
      if (!api || !telemetry.connected) return { ok: false, error: "Robot is offline" };
      try {
        // after an emergency stop the robot refuses manual driving → switch it to MANUAL first
        if (telemetry.state === "E_STOP") await api.sendCommand("MANUAL").catch(() => {});
        const l = capSpeed(left), r = capSpeed(right);
        const seq = ++driveSeq;
        await api.driveManual(l, r);
        if (seq === driveSeq) {
          // the robot accepted it → move the marker the same way
          const now = performance.now();
          stepPose(now);
          free = true;
          localDriveAt = now;
          wheels = { l, r, until: now + DEADMAN };
        }
        return { ok: true };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    },
    get isConnected() { return telemetry.connected; },

    // ─── Full control (robot control panel) ───
    subscribeRaw(l) { start(); rawListeners.add(l); return () => rawListeners.delete(l); },
    getRaw: () => raw,
    // any POST /api/command: E_STOP · MANUAL · AUTO · RESUME · RETURN_CHARGE · RESET_BATTERY · AUDIO_DONE
    async command(cmd) {
      if (!api || !telemetry.connected) return { ok: false, error: "Robot is offline" };
      if (cmd === "RETURN_CHARGE" && (robot.status === "tour" || robot.status === "paused")) robot.toCharge = true;
      if (cmd === "AUTO" || cmd === "E_STOP") robot.toCharge = false;
      try {
        const data = await api.sendCommand(cmd);
        return { ok: data.ok !== false, data, error: data.error };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    },
    // POST /api/tuning
    async tune(params) {
      if (!api || !telemetry.connected) return { ok: false, error: "Robot is offline" };
      const capped = { ...params };
      ["normalSpeed", "safeSpeed", "turnSpeed"].forEach((k) => { if (capped[k] != null) capped[k] = Math.max(0, capSpeed(capped[k])); });
      try { const data = await api.updateTuning(capped); return { ok: data.ok !== false, data, error: data.error }; }
      catch (e) { return { ok: false, error: e.message }; }
    },
    // POST /api/motor-config
    async motorConfig(params) {
      if (!api || !telemetry.connected) return { ok: false, error: "Robot is offline" };
      const cfg = { ...params };
      if (cfg.minPwm != null) cfg.minPwm = Math.max(0, capSpeed(cfg.minPwm));
      try { const data = await api.updateMotorConfig(cfg); return { ok: data.ok !== false, data, error: data.error }; }
      catch (e) { return { ok: false, error: e.message }; }
    },
    apiUrl,
  };
}

// ─── One store per robot (created on first use) ────────────────────
const stores = new Map();
export function getRobotStore(id) {
  const key = Number(id);
  if (!stores.has(key)) {
    const cfg = ROBOTS.find((r) => r.id === key);
    stores.set(key, createRobotStore({ apiUrl: cfg?.apiUrl || null }));
  }
  return stores.get(key);
}

// RoboGuide 01 — kept under the old name so existing code (low-battery warning …) keeps working
export const robotStore = getRobotStore(1);
