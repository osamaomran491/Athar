// RobotControlPanel.jsx — full control of one robot over its ESP32 API (shown on /robots/:id).
//   GET  /api/telemetry     → status, battery, distance, IR array, motor pins, tuning, raw JSON
//   POST /api/command       → AUTO · RESUME · AUDIO_DONE · RETURN_CHARGE · MANUAL · RESET_BATTERY · E_STOP
//   POST /api/manual        → hold-to-drive D-pad, keyboard (WASD / arrows, Space = stop), wheel tests, custom L/R
//   POST /api/tuning        → Kp, Kd, speeds, 180° time, obstacle distance, IR polarity (RAM or Flash)
//   POST /api/motor-config  → invert / swap sides, brake mode, power scale, min PWM (RAM or Flash)
// Telemetry comes from the robot store (already polled every 400 ms), so this panel does no polling of its own.
import { useEffect, useRef, useState } from "react";
import {
  LuPlay, LuOctagon, LuZap, LuBatteryFull, LuHand, LuMessageCircle, LuRotateCcw,
  LuGauge, LuCpu, LuRadar, LuSave, LuSlidersHorizontal, LuCode, LuRoute, LuScanLine,
  LuRefreshCw, LuGamepad2, LuWrench, LuCompass,
} from "react-icons/lu";
import { useRobotControl } from "../../hooks/useRobotSim";
import { ROBOT_STATES, ROBOT_MODES, POWER_MODES, HARDWARE_MODES, MAX_SPEED } from "../../data/robotsData";

const HEARTBEAT_MS = 200; // the robot stops by itself 600 ms after the last /api/manual (deadman)

const KEYS = {
  KeyW: { id: "fwd", l: 1, r: 1 }, ArrowUp: { id: "fwd", l: 1, r: 1 },
  KeyS: { id: "back", l: -1, r: -1 }, ArrowDown: { id: "back", l: -1, r: -1 },
  KeyA: { id: "left", l: -1, r: 1 }, ArrowLeft: { id: "left", l: -1, r: 1 },
  KeyD: { id: "right", l: 1, r: -1 }, ArrowRight: { id: "right", l: 1, r: -1 },
};

const COMMANDS = [
  { cmd: "AUTO", label: "Start Tour", icon: LuRoute },
  { cmd: "RESUME", label: "Resume", icon: LuPlay },
  { cmd: "AUDIO_DONE", label: "Explanation Done", icon: LuMessageCircle },
  { cmd: "RETURN_CHARGE", label: "Return to Charge", icon: LuZap },
  { cmd: "MANUAL", label: "Manual Mode", icon: LuHand },
  { cmd: "RESET_BATTERY", label: "Reset Battery", icon: LuBatteryFull },
];

const TUNING_FIELDS = [
  { key: "kp", label: "Kp (response)", hint: "0 – 120", step: 0.5, float: true },
  { key: "kd", label: "Kd (damping)", hint: "0 – 120", step: 0.5, float: true },
  { key: "normalSpeed", label: "Tour speed", hint: `60 – ${MAX_SPEED}`, step: 5, max: MAX_SPEED },
  { key: "safeSpeed", label: "Power-saving speed", hint: `50 – ${MAX_SPEED}`, step: 5, max: MAX_SPEED },
  { key: "turnSpeed", label: "Turning speed", hint: `60 – ${MAX_SPEED}`, step: 5, max: MAX_SPEED },
  { key: "turn180Ms", label: "180° turn time (ms)", hint: "200 – 5000", step: 25 },
  { key: "obstacleStopCm", label: "Obstacle stop (cm)", hint: "5 – 100", step: 1, float: true },
];
const MOTOR_SELECTS = [
  { key: "invertLeft", label: "Left side direction", opts: ["Normal", "Inverted"] },
  { key: "invertRight", label: "Right side direction", opts: ["Normal", "Inverted"] },
  { key: "swapSides", label: "Swap sides (L ↔ R)", opts: ["Normal", "Swapped"] },
  { key: "brakeOnStop", label: "When stopping", opts: ["Coast", "Active brake"] },
];
const MOTOR_NUMBERS = [
  { key: "leftScale", label: "Left power (%)", hint: "50 – 100", min: 50, max: 100, step: 1 },
  { key: "rightScale", label: "Right power (%)", hint: "50 – 100", min: 50, max: 100, step: 1 },
  { key: "minPwm", label: "Minimum PWM", hint: `0 – ${MAX_SPEED}`, min: 0, max: MAX_SPEED, step: 5 },
];
const TABS = [
  { key: "tuning", label: "Live Tuning", icon: LuGauge },
  { key: "motor", label: "Motor Setup", icon: LuSlidersHorizontal },
  { key: "tests", label: "Motor Tests", icon: LuWrench },
  { key: "raw", label: "Raw Data", icon: LuCode },
];

const TUNING_DEFAULTS = { kp: 28, kd: 14, normalSpeed: MAX_SPEED, safeSpeed: 90, turnSpeed: 110, turn180Ms: 1200, obstacleStopCm: 20, irBlackIsHigh: true };
const MOTOR_DEFAULTS = { invertLeft: false, invertRight: false, swapSides: false, brakeOnStop: false, leftScale: 100, rightScale: 100, minPwm: 0 };

const SPEED_KEYS = ["normalSpeed", "safeSpeed", "turnSpeed"];
const pickTuning = (t = {}) => Object.fromEntries(Object.entries(TUNING_DEFAULTS).map(([k, v]) => {
  const val = t[k] ?? v;
  return [k, SPEED_KEYS.includes(k) ? Math.min(Number(val) || 0, MAX_SPEED) : val]; // robot may still hold a faster value
}));
const pickMotor = (m = {}) => ({
  invertLeft: !!m.invertLeft, invertRight: !!m.invertRight, swapSides: !!m.swapSides, brakeOnStop: !!m.brakeOnStop,
  leftScale: m.leftScale ?? 100, rightScale: m.rightScale ?? 100, minPwm: Math.min(m.minPwm ?? 0, MAX_SPEED),
});
const clampPwm = (v) => Math.max(-MAX_SPEED, Math.min(MAX_SPEED, parseInt(v, 10) || 0));

// ─── small building blocks ──────────────────────────────────────────
function Card({ icon: Icon, title, aside, className = "", children }) {
  return (
    <section className={`glass-card rcp-card ${className}`}>
      {title && (
        <header className="rcp-card__head">
          <h2 className="rcp-card__title">{Icon && <Icon className="rcp-card__icon" />}{title}</h2>
          {aside}
        </header>
      )}
      {children}
    </section>
  );
}

const Pill = ({ tone = "muted", children }) => <span className={`rcp-pill rcp-pill--${tone}`}>{children}</span>;

function Field({ label, hint, children }) {
  return (
    <label className="rcp-field">
      <span className="rcp-field__label">{label}{hint && <em>{hint}</em>}</span>
      {children}
    </label>
  );
}

function Stat({ icon: Icon, label, value, tone = "ink", bar, barTone, children }) {
  return (
    <article className="glass-card rcp-stat">
      <p className="rcp-stat__label"><Icon className="rcp-stat__icon" />{label}</p>
      <p className={`rcp-stat__value rcp-tone--${tone}`}>{value}</p>
      {bar != null && (
        <div className="rcp-bar"><div className={`rcp-bar__fill rcp-bar__fill--${barTone}`} style={{ width: `${Math.max(0, Math.min(100, bar))}%` }} /></div>
      )}
      <div className="rcp-stat__meta">{children}</div>
    </article>
  );
}

function Status({ log }) {
  return <p className={`rcp-status ${log.ok ? "" : "rcp-status--err"}`}>{log.text}</p>;
}

// ─── hold-to-drive (one heartbeat for the whole panel) ──────────────
function useHoldDrive(drive, enabled, onLog) {
  const timer = useRef(null);
  const [active, setActive] = useState(null);

  const send = async (l, r) => {
    const res = await drive(l, r);
    const text = !res.ok ? `Drive failed: ${res.error}` : l === 0 && r === 0 ? "Stopped." : `Driving · left ${l}, right ${r}`;
    onLog({ text, ok: res.ok });
  };
  const stop = (force = false) => {
    const wasDriving = !!timer.current;
    clearInterval(timer.current);
    timer.current = null;
    setActive(null);
    if (wasDriving || force) send(0, 0);
  };
  const start = (id, l, r) => {
    if (!enabled) return;
    clearInterval(timer.current);
    setActive(id);
    send(l, r);
    timer.current = setInterval(() => send(l, r), HEARTBEAT_MS);
  };

  // robot went offline → just stop the heartbeat
  useEffect(() => { if (!enabled) { clearInterval(timer.current); timer.current = null; setActive(null); } }, [enabled]);
  // leaving the page / tab while driving → stop the robot
  useEffect(() => {
    const onHide = () => { if (timer.current && (document.hidden || !document.hasFocus())) stop(); };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("blur", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("blur", onHide);
    };
  });
  useEffect(() => () => { if (timer.current) { clearInterval(timer.current); drive(0, 0); } }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return { active, start, stop };
}

function HoldButton({ id, hold, l, r, disabled, className = "", title, children }) {
  const press = (e) => {
    e.preventDefault();
    if (disabled) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    hold.start(id, typeof l === "function" ? l() : l, typeof r === "function" ? r() : r);
  };
  const release = () => { if (hold.active === id) hold.stop(); };
  return (
    <button
      type="button" title={title} aria-label={title}
      className={`${className} ${hold.active === id ? "is-active" : ""}`}
      disabled={disabled}
      onPointerDown={press} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
    </button>
  );
}

// ─── the panel ──────────────────────────────────────────────────────
export default function RobotControlPanel({ robotId }) {
  const { connected, data, latency, updatedAt, apiUrl, drive, command, tune, motorConfig } = useRobotControl(robotId);
  const d = data || {};
  const off = !connected;

  const [tab, setTab] = useState("tuning");
  const [driveLog, setDriveLog] = useState({ text: "Hold a direction to move. Release to stop.", ok: true });
  const [cmdLog, setCmdLog] = useState({ text: "", ok: true });
  const [busyCmd, setBusyCmd] = useState(null);
  const [tuneLog, setTuneLog] = useState({ text: "Changes apply instantly, no firmware upload needed.", ok: true });
  const [motorLog, setMotorLog] = useState({ text: "Fix motor directions and balance without re-flashing.", ok: true });

  // manual drive
  const [speed, setSpeed] = useState(100);
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const sp = (k) => () => k * speedRef.current;
  const [customL, setCustomL] = useState(0);
  const [customR, setCustomR] = useState(-100);
  const hold = useHoldDrive(drive, !off, setDriveLog);

  // forms: filled from the robot the first time it answers (and on "Reload from robot")
  const [tuning, setTuning] = useState(TUNING_DEFAULTS);
  const [motor, setMotor] = useState(MOTOR_DEFAULTS);
  const loaded = useRef({ tuning: false, motor: false });
  useEffect(() => {
    if (!data) { loaded.current = { tuning: false, motor: false }; return; }
    if (!loaded.current.tuning && data.tuning) { setTuning(pickTuning(data.tuning)); loaded.current.tuning = true; }
    if (!loaded.current.motor && data.motor) { setMotor(pickMotor(data.motor)); loaded.current.motor = true; }
  }, [data]);

  // keyboard: WASD / arrows to drive, Space = stop
  const keyRef = useRef(null);
  const holdRef = useRef(hold);
  holdRef.current = hold;
  useEffect(() => {
    const typing = (t) => ["INPUT", "SELECT", "TEXTAREA"].includes(t?.tagName) || t?.isContentEditable;
    const down = (e) => {
      if (off || typing(e.target)) return;
      if (e.code === "Space") { e.preventDefault(); keyRef.current = null; holdRef.current.stop(true); return; }
      const k = KEYS[e.code];
      if (!k || e.repeat || keyRef.current === e.code) return;
      e.preventDefault();
      keyRef.current = e.code;
      holdRef.current.start(k.id, k.l * speedRef.current, k.r * speedRef.current);
    };
    const up = (e) => { if (keyRef.current === e.code) { keyRef.current = null; holdRef.current.stop(); } };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, [off]);

  const runCommand = async (cmd, label) => {
    setBusyCmd(cmd);
    const res = await command(cmd);
    setBusyCmd(null);
    setCmdLog({ text: res.ok ? `${label} sent` : `${label} failed: ${res.error || "robot refused"}`, ok: res.ok });
  };

  const sendTuning = async (save) => {
    const payload = { save, irBlackIsHigh: String(tuning.irBlackIsHigh) === "true" };
    TUNING_FIELDS.forEach(({ key, float }) => {
      const v = float ? parseFloat(tuning[key]) : parseInt(tuning[key], 10);
      if (Number.isFinite(v)) payload[key] = v;
    });
    SPEED_KEYS.forEach((k) => { if (payload[k] != null) payload[k] = Math.max(0, Math.min(MAX_SPEED, payload[k])); });
    setTuning((t) => ({ ...t, ...Object.fromEntries(SPEED_KEYS.filter((k) => payload[k] != null).map((k) => [k, payload[k]])) }));
    setTuneLog({ text: "Updating…", ok: true });
    const res = await tune(payload);
    setTuneLog(res.ok
      ? { text: res.data?.saved ? "Applied and saved to flash." : "Applied (until the robot restarts).", ok: true }
      : { text: `Tuning failed: ${res.error}`, ok: false });
  };

  const sendMotor = async (save) => {
    const payload = {
      ...motor,
      leftScale: parseInt(motor.leftScale, 10) || 100,
      rightScale: parseInt(motor.rightScale, 10) || 100,
      minPwm: Math.max(0, Math.min(MAX_SPEED, parseInt(motor.minPwm, 10) || 0)),
      save,
    };
    setMotor((mm) => ({ ...mm, minPwm: payload.minPwm }));
    setMotorLog({ text: "Updating…", ok: true });
    const res = await motorConfig(payload);
    setMotorLog(res.ok
      ? { text: res.data?.saved ? "Applied and saved to flash." : "Applied (until the robot restarts).", ok: true }
      : { text: `Motor setup failed: ${res.error}`, ok: false });
  };

  // ─── derived telemetry ───
  const st = off ? { label: "Offline", tone: "muted" } : ROBOT_STATES[d.state] || { label: d.state || "—", tone: "gold" };
  const mode = ROBOT_MODES[d.mode];
  const power = POWER_MODES[d.powerMode];
  const b = d.battery || {};
  const pct = Number(b.percent ?? 0);
  const volt = Number(b.voltage ?? 0);
  const curr = Number(b.current ?? 0);
  const battTone = pct <= 10 ? "red" : pct <= 20 ? "amber" : "green";
  const obsLimit = Number(d.tuning?.obstacleStopCm ?? 20);
  const dist = Number(d.distanceCm ?? 0);
  const blocked = connected && dist < obsLimit;
  const m = d.motor || {};
  const ir = Array.isArray(d.ir) ? d.ir.slice(0, 5) : [0, 0, 0, 0, 0];
  const dash = (v) => (off ? "--" : v);

  return (
    <div className={`rcp ${off ? "rcp--offline" : ""}`}>
      {/* ── 1. status header + all tour commands ── */}
      <Card className="rcp-hero">
        <div className="rcp-hero__top">
          <div className="rcp-hero__state">
            <span className={`rcp-hero__dot ${connected ? "is-on" : ""}`} />
            <div>
              <p className="rcp-hero__label">Current status</p>
              <p className={`rcp-hero__value rcp-tone--${st.tone}`}>{st.label}</p>
            </div>
          </div>
          <div className="rcp-hero__pills">
            {mode && <Pill tone={mode.tone}>{mode.label}</Pill>}
            {power && <Pill tone={power.tone}>{power.label}</Pill>}
            {d.hardwareMode && <Pill tone="gold">{HARDWARE_MODES[d.hardwareMode] || d.hardwareMode}</Pill>}
          </div>
          <button type="button" className="rcp-estop" disabled={off || !!busyCmd} onClick={() => runCommand("E_STOP", "Emergency stop")}>
            <LuOctagon /> Emergency Stop
          </button>
        </div>

        <div className="rcp-actions">
          {COMMANDS.map(({ cmd, label, icon: Icon }) => (
            <button key={cmd} type="button" className="rcp-action" disabled={off || !!busyCmd}
              onClick={() => runCommand(cmd, label)} title={`POST /api/command · ${cmd}`}>
              <Icon className="rcp-action__icon" />
              <span>{busyCmd === cmd ? "Sending…" : label}</span>
            </button>
          ))}
        </div>

        <footer className="rcp-hero__foot">
          <span>{apiUrl || "No robot address"}</span>
          <span>{connected ? `${latency ?? "—"} ms` : "Waiting for the robot…"}</span>
          <span>{updatedAt ? `Updated ${new Date(updatedAt).toLocaleTimeString()}` : ""}</span>
          {cmdLog.text && <span className={cmdLog.ok ? "rcp-ok" : "rcp-err"}>{cmdLog.text}</span>}
        </footer>
      </Card>

      {/* ── 2. live numbers ── */}
      <div className="rcp-stats">
        <Stat icon={LuBatteryFull} label="Battery" value={off ? "--%" : `${pct}%`} tone={off ? "muted" : battTone} bar={off ? 0 : pct} barTone={battTone}>
          <span>{dash(volt.toFixed(2))} V</span>
          <span>{off ? "-- A" : curr < 0 ? `Charging ${Math.abs(curr).toFixed(2)} A` : `${curr.toFixed(2)} A`}</span>
          <span>{dash((volt * curr).toFixed(1))} W</span>
        </Stat>
        <Stat icon={LuRadar} label="Distance Ahead" value={off ? "-- cm" : `${dist.toFixed(1)} cm`} tone={off ? "muted" : blocked ? "red" : "ink"}
          bar={off ? 0 : (dist / 200) * 100} barTone={blocked ? "red" : "gold"}>
          <span>Stops at {obsLimit} cm</span>
          {!off && <span className={blocked ? "rcp-err" : "rcp-ok"}>{blocked ? "Obstacle" : "Clear"}</span>}
        </Stat>
        <Stat icon={LuCompass} label="Movement" value={off ? "--" : d.direction || "—"}>
          <span>Speed {dash(d.speed ?? 0)}</span>
          <span>Artifacts visited {dash(d.artifacts ?? 0)}</span>
        </Stat>
        <Stat icon={LuCpu} label="Control Loop" value={off ? "-- µs" : `${d.controlLoopUs ?? 0} µs`}>
          <span>Battery sensor {off || b.sensorOk == null ? "--" : b.sensorOk ? "OK" : "Fault"}</span>
        </Stat>
      </div>

      {/* ── 3. manual drive + sensors ── */}
      <div className="rcp-split">
        <Card icon={LuGamepad2} title="Manual Drive" aside={<Pill tone="muted">Auto-stop 600 ms</Pill>}>
          <div className="rcp-drive">
            <div className="rcp-dpad">
              <HoldButton id="fwd" hold={hold} l={sp(1)} r={sp(1)} disabled={off} className="rcp-dpad__btn rcp-dpad__btn--up" title="Forward (W)">▲</HoldButton>
              <HoldButton id="left" hold={hold} l={sp(-1)} r={sp(1)} disabled={off} className="rcp-dpad__btn rcp-dpad__btn--left" title="Turn left (A)">◀</HoldButton>
              <button type="button" className="rcp-dpad__btn rcp-dpad__btn--stop" disabled={off}
                onClick={() => { keyRef.current = null; hold.stop(true); }} title="Stop (Space)">■</button>
              <HoldButton id="right" hold={hold} l={sp(1)} r={sp(-1)} disabled={off} className="rcp-dpad__btn rcp-dpad__btn--right" title="Turn right (D)">▶</HoldButton>
              <HoldButton id="back" hold={hold} l={sp(-1)} r={sp(-1)} disabled={off} className="rcp-dpad__btn rcp-dpad__btn--down" title="Backward (S)">▼</HoldButton>
            </div>

            <div className="rcp-drive__side">
              <Field label="Speed" hint={`${speed} / ${MAX_SPEED}`}>
                <input type="range" className="rcp-range" min="60" max={MAX_SPEED} step="5" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} />
              </Field>
              <p className="rcp-keys"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> or arrows to drive · <kbd>Space</kbd> to stop</p>
              <div className="rcp-row">
                <button type="button" className="rcp-btn rcp-btn--outline" disabled={off || !!busyCmd} onClick={() => runCommand("MANUAL", "Manual mode")}>
                  <LuHand /> Manual mode
                </button>
                <button type="button" className="rcp-btn rcp-btn--primary" disabled={off || !!busyCmd} onClick={() => runCommand("AUTO", "Autonomous mode")}>
                  <LuRoute /> Back to auto
                </button>
              </div>
            </div>
          </div>
          <Status log={off ? { text: "Robot is offline. Controls are locked.", ok: true } : driveLog} />
        </Card>

        <Card icon={LuScanLine} title="Line Sensors"
          aside={<Pill tone="muted">{d.tuning?.irBlackIsHigh == null ? "IR" : d.tuning.irBlackIsHigh ? "Black = 1" : "White = 1"}</Pill>}>
          <div className="rcp-ir">
            {ir.map((v, i) => (
              <div key={i} className={`rcp-ir__node ${v === 1 ? "is-on" : ""}`}>
                <span className="rcp-ir__led" />
                <strong>{v}</strong>
                <span>IR {i + 1}</span>
              </div>
            ))}
          </div>
          <table className="rcp-pins">
            <thead><tr><th>Motor</th><th>IN1</th><th>IN2</th><th>PWM</th></tr></thead>
            <tbody>
              <tr><td>Left <em>42 / 40 / 39</em></td><td>{m.leftIn1 ?? 0}</td><td>{m.leftIn2 ?? 0}</td><td>{m.leftPwm ?? 0}</td></tr>
              <tr><td>Right <em>41 / 1 / 2</em></td><td>{m.rightIn1 ?? 0}</td><td>{m.rightIn2 ?? 0}</td><td>{m.rightPwm ?? 0}</td></tr>
            </tbody>
          </table>
        </Card>
      </div>

      {/* ── 4. settings (tabs) ── */}
      <Card className="rcp-settings">
        <nav className="rcp-tabs" role="tablist">
          {TABS.map(({ key, label, icon: Icon }) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key}
              className={`rcp-tab ${tab === key ? "is-active" : ""}`} onClick={() => setTab(key)}>
              <Icon /> {label}
            </button>
          ))}
        </nav>

        {tab === "tuning" && (
          <div className="rcp-pane">
            <div className="rcp-form">
              {TUNING_FIELDS.map((f) => (
                <Field key={f.key} label={f.label} hint={f.hint}>
                  <input className="rcp-input" type="number" step={f.step} max={f.max} value={tuning[f.key]}
                    onChange={(e) => setTuning({ ...tuning, [f.key]: e.target.value })} />
                </Field>
              ))}
              <Field label="IR sensor polarity">
                <select className="rcp-input" value={String(tuning.irBlackIsHigh)}
                  onChange={(e) => setTuning({ ...tuning, irBlackIsHigh: e.target.value === "true" })}>
                  <option value="true">Detects black line</option>
                  <option value="false">Detects white line</option>
                </select>
              </Field>
            </div>
            <div className="rcp-pane__foot">
              <Status log={tuneLog} />
              <button type="button" className="rcp-btn rcp-btn--ghost" disabled={!data?.tuning} onClick={() => setTuning(pickTuning(data.tuning))}><LuRotateCcw /> Reload</button>
              <button type="button" className="rcp-btn rcp-btn--outline" disabled={off} onClick={() => sendTuning(false)}><LuPlay /> Apply</button>
              <button type="button" className="rcp-btn rcp-btn--primary" disabled={off} onClick={() => sendTuning(true)}><LuSave /> Apply &amp; Save</button>
            </div>
          </div>
        )}

        {tab === "motor" && (
          <div className="rcp-pane">
            <div className="rcp-form">
              {MOTOR_SELECTS.map(({ key, label, opts }) => (
                <Field key={key} label={label}>
                  <select className="rcp-input" value={String(motor[key])} onChange={(e) => setMotor({ ...motor, [key]: e.target.value === "true" })}>
                    <option value="false">{opts[0]}</option>
                    <option value="true">{opts[1]}</option>
                  </select>
                </Field>
              ))}
              {MOTOR_NUMBERS.map(({ key, label, hint, min, max, step }) => (
                <Field key={key} label={label} hint={hint}>
                  <input className="rcp-input" type="number" min={min} max={max} step={step} value={motor[key]}
                    onChange={(e) => setMotor({ ...motor, [key]: e.target.value })} />
                </Field>
              ))}
            </div>
            <div className="rcp-pane__foot">
              <Status log={motorLog} />
              <button type="button" className="rcp-btn rcp-btn--ghost" disabled={!data?.motor} onClick={() => setMotor(pickMotor(data.motor))}><LuRefreshCw /> Reload</button>
              <button type="button" className="rcp-btn rcp-btn--outline" disabled={off} onClick={() => sendMotor(false)}><LuPlay /> Apply</button>
              <button type="button" className="rcp-btn rcp-btn--primary" disabled={off} onClick={() => sendMotor(true)}><LuSave /> Apply &amp; Save</button>
            </div>
          </div>
        )}

        {tab === "tests" && (
          <div className="rcp-pane">
            <p className="rcp-hint">Hold a button to spin one wheel at the speed set in Manual Drive ({speed}).</p>
            <div className="rcp-tests">
              <HoldButton id="lf" hold={hold} l={sp(1)} r={0} disabled={off} className="rcp-btn rcp-btn--outline" title="Left wheel forward">Left · Forward</HoldButton>
              <HoldButton id="lb" hold={hold} l={sp(-1)} r={0} disabled={off} className="rcp-btn rcp-btn--outline" title="Left wheel backward">Left · Backward</HoldButton>
              <HoldButton id="rf" hold={hold} l={0} r={sp(1)} disabled={off} className="rcp-btn rcp-btn--outline" title="Right wheel forward">Right · Forward</HoldButton>
              <HoldButton id="rb" hold={hold} l={0} r={sp(-1)} disabled={off} className="rcp-btn rcp-btn--outline" title="Right wheel backward">Right · Backward</HoldButton>
            </div>
            <p className="rcp-hint" style={{ marginTop: 22 }}>Custom test: any PWM per side (−{MAX_SPEED} to {MAX_SPEED}).</p>
            <div className="rcp-form rcp-form--custom">
              <Field label="Left PWM">
                <input className="rcp-input" type="number" min={-MAX_SPEED} max={MAX_SPEED} step="5" value={customL} onChange={(e) => setCustomL(e.target.value)} />
              </Field>
              <Field label="Right PWM">
                <input className="rcp-input" type="number" min={-MAX_SPEED} max={MAX_SPEED} step="5" value={customR} onChange={(e) => setCustomR(e.target.value)} />
              </Field>
              <HoldButton id="custom" hold={hold} l={() => clampPwm(customL)} r={() => clampPwm(customR)} disabled={off}
                className="rcp-btn rcp-btn--primary" title="Hold to run the custom test">Hold to Run</HoldButton>
            </div>
            <Status log={off ? { text: "Robot is offline.", ok: true } : driveLog} />
          </div>
        )}

        {tab === "raw" && (
          <div className="rcp-pane">
            <pre className="rcp-json">{data ? JSON.stringify(data, null, 2) : "Waiting for the robot…"}</pre>
          </div>
        )}
      </Card>
    </div>
  );
}
