// robotStore.js — one independent store PER ROBOT, each talking to its own robot over the robot's HTTP API
// (src/services/api_endpoints.js → AtharRobotAPI, ESP32-S3 at http://192.168.4.1 by default).
//
// • A robot is "offline" (status = offline, battery = null → shown as "--") until its API answers.
// • Once connected, we read GET /api/telemetry every POLL_MS: battery %, state, voltage/current, distance, artifacts.
// • Manual drive: POST /api/manual (D-pad on the Robots page, hold a button to move)
// • Commands:  Pause → E_STOP · Play → RESUME · Send to Charging → RETURN_CHARGE   (POST /api/command)
// • Robots never affect each other: each one has its own URL, state and map marker.
//
// POSITION: /api/telemetry has no x/y, so the map marker is an ESTIMATE from the robot state + the number of
// artifacts it has stopped at (it sits at that artifact's stop, crawls toward the next one while following the
// line, and crawls back to the dock while returning). If the firmware later sends `progress` (0 = dock … 1 = end
// of track) or `x`/`y` in the telemetry, the exact value is used automatically.
import AtharRobotAPI from "../services/api_endpoints";
import { ROUTE, ROBOTS, STOPS, MAX_SPEED } from "./robotsData";

// every speed sent to the robot is kept within ±MAX_SPEED
const capSpeed = (v) => Math.max(-MAX_SPEED, Math.min(MAX_SPEED, Math.round(Number(v) || 0)));

const POLL_MS = 400; // telemetry refresh while connected
const RECONNECT = 2000; // ms between attempts while the robot is not answering
const OFFLINE_AFTER = 3; // failed polls in a row before the robot is shown as Offline
const CRAWL = 0.02; // estimated speed along the track (fraction of the track per second) — tune to the real robot

// ─── Track geometry (turns "progress" into an x/y point and back) ───
const pts = ROUTE;
const cum = [0];
for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
export const LENGTH = cum[cum.length - 1];

export function pointAt(s) {
  const d = Math.max(0, Math.min(LENGTH, s));
  let i = 1;
  while (i < cum.length - 1 && cum[i] < d) i++;
  const t = (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
  const a = pts[i - 1], b = pts[i];
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

// where a point sits along the track (0…1)
function progressOf(p) {
  let best = { d: Infinity, s: 0 };
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const abx = b.x - a.x, aby = b.y - a.y;
    const len2 = abx * abx + aby * aby || 1;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / len2));
    const d = Math.hypot(p.x - (a.x + abx * t), p.y - (a.y + aby * t));
    if (d < best.d) best = { d, s: cum[i - 1] + Math.sqrt(len2) * t };
  }
  return best.s / LENGTH;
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
const RETURNING = new Set(["RETURN_UTURN", "RETURNING_START"]);

const EMPTY_TELEMETRY = {
  voltage: 0, current: 0, power: 0, charging: false, connected: false,
  state: "", mode: "", powerMode: "", distanceCm: 0, artifacts: 0,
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

  function updatePosition(data, dt) {
    // exact position, if the firmware ever sends it
    if (data.progress != null && Number.isFinite(Number(data.progress))) {
      est = Math.max(0, Math.min(1, Number(data.progress)));
      target = pointAt(est * LENGTH);
      return;
    }
    if (data.x != null && data.y != null && Number.isFinite(Number(data.x)) && Number.isFinite(Number(data.y))) {
      target = { x: Number(data.x), y: Number(data.y) };
      return;
    }
    // otherwise estimate it
    const k = Math.max(0, Math.min(STOP_P.length, Number(data.artifacts) || 0));
    if (data.state === "CHARGING") est = 0;
    else if (AT_ARTIFACT.has(data.state) && k > 0) est = ANCHORS[k];
    else if (RETURNING.has(data.state)) est = Math.max(0, est - CRAWL * dt);
    else if (data.state === "FOLLOWING" || data.state === "TURN_BACK" || data.state === "CLEAR_LINE") {
      const next = k < STOP_P.length ? STOP_P[k] - 0.01 : 1;
      est = Math.min(Math.max(est, ANCHORS[k]) + CRAWL * dt, next);
    }
    target = pointAt(est * LENGTH);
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

    updatePosition(data, dt);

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
      const dx = target.x - current.x;
      const dy = target.y - current.y;
      if (Math.abs(dx) > 0.05 || Math.abs(dy) > 0.05) {
        current = { x: current.x + dx * k, y: current.y + dy * k };
      }
      frameListeners.forEach((f) => f(current));
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  return {
    subscribe(l) { start(); listeners.add(l); return () => listeners.delete(l); },
    getSnapshot: () => snapshot,
    onFrame(f) { start(); frameListeners.add(f); f(current); return () => frameListeners.delete(f); },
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
        await api.driveManual(capSpeed(left), capSpeed(right));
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
