// robotStore.js — one independent store PER ROBOT, each with its own ESP32 WebSocket.
//
// • A robot is "offline" (status = offline, battery = null → shown as "--") until its ESP32 connects.
// • Once connected, battery %, status, telemetry and the map position come from that robot's ESP32.
// • Robots never affect each other: each one has its own connection, state and map marker.
//
// Messages an ESP32 sends (JSON, every field is optional):
//   {
//     "percent":  87,            // battery %
//     "charging": false,         // true while on the dock
//     "status":   "MOVING",      // MOVING | STOPPED | STALL | RETURNING | CHARGING
//     "voltage":  7.92, "current": 0.84, "power": 6.6,
//     "progress": 0.42           // position along the track: 0 = charging dock … 1 = end of track
//     // or, instead of progress, a direct map position:  "x": 560, "y": 485
//   }
//
// Commands the dashboard sends to an ESP32:
//   { "action": "STOP" } · { "action": "FORWARD" } · { "action": "CHARGE" }
import { ROUTE, ROBOTS } from "./robotsData";

const RECONNECT = 2000; // ms before retrying a lost connection

// ─── Track geometry (turns "progress" into an x/y point) ────────────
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

const STATUS_MAP = {
  MOVING: "tour",
  FORWARD: "tour",
  TOUR: "tour",
  STOPPED: "paused",
  STALL: "paused",
  PAUSED: "paused",
  RETURNING: "returning",
  CHARGING: "charging",
};

const EMPTY_TELEMETRY = { voltage: 0, current: 0, power: 0, charging: false, connected: false };

function createRobotStore({ wsUrl }) {
  // live values (only meaningful while connected)
  const robot = { status: "paused", battery: null, toCharge: false };
  let telemetry = { ...EMPTY_TELEMETRY };
  let telemetrySnapshot = { ...telemetry };
  let snapshot = { status: "offline", battery: null };

  let current = pointAt(0);
  let target = pointAt(0);

  const listeners = new Set();
  const frameListeners = new Set();
  const telemetryListeners = new Set();
  let started = false;
  let autoChargeSent = false;
  let ws = null;
  let reconnectTimer = null;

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

  function sendToESP(cmd) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(cmd));
      return true;
    }
    return false;
  }

  function handleMessage(data) {
    if (data.percent != null) robot.battery = Number(data.percent);
    if (data.charging != null) telemetry.charging = !!data.charging;
    if (data.voltage != null) telemetry.voltage = Number(data.voltage);
    if (data.current != null) telemetry.current = Number(data.current);
    if (data.power != null) telemetry.power = Number(data.power);

    if (data.charging) {
      robot.toCharge = false;
      robot.status = "charging";
    } else if (data.status) {
      robot.status = STATUS_MAP[String(data.status).toUpperCase()] || robot.status;
    } else if (data.charging === false && robot.status === "charging") {
      robot.status = "paused";
    }

    if (data.progress != null && Number.isFinite(Number(data.progress))) {
      target = pointAt(Math.max(0, Math.min(1, Number(data.progress))) * LENGTH);
    } else if (data.x != null && data.y != null && Number.isFinite(Number(data.x)) && Number.isFinite(Number(data.y))) {
      target = { x: Number(data.x), y: Number(data.y) };
    }

    // auto-send CHARGE once the real battery drops to <= 10%
    if (data.percent != null) {
      if (data.percent <= 10 && !data.charging && robot.status === "tour" && !autoChargeSent) {
        autoChargeSent = true;
        robot.toCharge = true;
        sendToESP({ action: "CHARGE" });
      } else if (data.percent > 10 || data.charging) {
        autoChargeSent = false;
      }
    }

    publish();
    publishTelemetry();
  }

  function goOffline() {
    telemetry = { ...EMPTY_TELEMETRY };
    robot.status = "paused";
    robot.battery = null;
    robot.toCharge = false;
    autoChargeSent = false;
    current = target = pointAt(0);
    publish();
    publishTelemetry();
  }

  function scheduleReconnect() {
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, RECONNECT);
  }

  function connect() {
    try {
      ws = new WebSocket(wsUrl);
    } catch {
      scheduleReconnect();
      return;
    }
    ws.onopen = () => {
      telemetry.connected = true;
      publish();
      publishTelemetry();
    };
    ws.onclose = () => {
      goOffline();
      scheduleReconnect();
    };
    ws.onerror = () => ws?.close();
    ws.onmessage = (event) => {
      try {
        handleMessage(JSON.parse(event.data));
      } catch (e) {
        console.warn("Bad message from ESP32:", e);
      }
    };
  }

  function start() {
    if (started || typeof window === "undefined") return;
    started = true;
    if (!wsUrl) return; // no ESP32 assigned to this robot yet → stays Offline
    connect();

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

    // Commands only reach the ESP32 while it is connected.
    // "Send to Charging" has priority: if it was pressed and the robot was paused before reaching
    // the dock, Play continues to the dock (it does NOT go back to the tour).
    pause() { sendToESP({ action: "STOP" }); },
    play() {
      const goCharge = robot.toCharge && robot.status !== "charging";
      sendToESP({ action: goCharge ? "CHARGE" : "FORWARD" });
    },
    charge() {
      if (robot.status === "tour" || robot.status === "paused") robot.toCharge = true;
      sendToESP({ action: "CHARGE" });
    },
    get isESPConnected() { return telemetry.connected; },
  };
}

// ─── One store per robot (created on first use) ────────────────────
const stores = new Map();
export function getRobotStore(id) {
  const key = Number(id);
  if (!stores.has(key)) {
    const cfg = ROBOTS.find((r) => r.id === key);
    stores.set(key, createRobotStore({ wsUrl: cfg?.wsUrl || null }));
  }
  return stores.get(key);
}

// RoboGuide 01 — kept under the old name so existing code (low-battery warning …) keeps working
export const robotStore = getRobotStore(1);
