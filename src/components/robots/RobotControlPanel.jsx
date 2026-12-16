// RobotControlPanel.jsx — full robot control (everything the ESP32 API offers), museum / antique styled.
//   GET  /api/telemetry     → status, battery, distance, IR array, motor pins, tuning, raw JSON
//   POST /api/command       → E_STOP · MANUAL · AUTO · RESUME · RETURN_CHARGE · RESET_BATTERY · AUDIO_DONE
//   POST /api/manual        → hold-to-drive D-pad, keyboard (WASD / arrows, Space = stop), wheel tests, custom L/R
//   POST /api/tuning        → Kp, Kd, speeds, 180° time, obstacle distance, IR polarity (RAM or Flash)
//   POST /api/motor-config  → invert / swap sides, brake mode, power scale, min PWM (RAM or Flash)
// Telemetry comes from the robot store (already polled every 400 ms), so no extra polling here.
import { useEffect, useRef, useState } from "react";
import {
  LuPlay, LuOctagon, LuZap, LuBatteryFull, LuHand, LuBot, LuMessageCircle, LuRotateCcw,
  LuGauge, LuCpu, LuRadar, LuSettings2, LuSave, LuSlidersHorizontal, LuKeyboard, LuCode,
  LuRoute, LuScanLine, LuCompass, LuRefreshCw, LuWifi,
} from "react-icons/lu";
import { useRobotControl } from "../../hooks/useRobotSim";
import { ROBOT_STATES, ROBOT_MODES, POWER_MODES, HARDWARE_MODES } from "../../data/robotsData";

const HEARTBEAT_MS = 200; // robot stops by itself 600 ms after the last /api/manual (deadman)

// ─── small building blocks ──────────────────────────────────────────
function Panel({ icon, title, ar, badge, className = "", children }) {
  return (
    <section className={`arc-panel ${className}`}>
      <span className="arc-panel__corner arc-panel__corner--tl" aria-hidden="true" />
      <span className="arc-panel__corner arc-panel__corner--tr" aria-hidden="true" />
      <span className="arc-panel__corner arc-panel__corner--bl" aria-hidden="true" />
      <span className="arc-panel__corner arc-panel__corner--br" aria-hidden="true" />
      <header className="arc-panel__head">
        <h2 className="arc-panel__title">
          {icon && <span className="arc-panel__icon">{icon}</span>}
          <span>
            {title}
            {ar && <small className="arc-panel__ar" dir="rtl">{ar}</small>}
          </span>
        </h2>
        {badge}
      </header>
      {children}
    </section>
  );
}

const Seal = ({ tone = "gold", children }) => <span className={`arc-seal arc-seal--${tone}`}>{children}</span>;

function Field({ label, hint, children }) {
  return (
    <label className="arc-field">
      <span className="arc-field__label"><span>{label}</span>{hint && <em>{hint}</em>}</span>
      {children}
    </label>
  );
}

// ─── hold-to-drive (one heartbeat for the whole panel) ──────────────
function useHoldDrive(drive, enabled, onLog) {
  const timer = useRef(null);
  const [active, setActive] = useState(null); // id of the pressed control

  const send = async (l, r) => {
    const res = await drive(l, r);
    onLog(res.ok ? `Manual → L=${l}, R=${r}` : `Manual error: ${res.error}`, res.ok);
  };
  const stop = (sendStop = true) => {
    const was = timer.current;
    clearInterval(timer.current);
    timer.current = null;
    setActive(null);
    if (sendStop && (was || sendStop === "force")) send(0, 0);
  };
  const start = (id, l, r) => {
    if (!enabled) return;
    clearInterval(timer.current);
    setActive(id);
    send(l, r);
    timer.current = setInterval(() => send(l, r), HEARTBEAT_MS);
  };

  useEffect(() => { if (!enabled) stop(false); }, [enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (timer.current) { clearInterval(timer.current); drive(0, 0); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // stop if the tab is hidden while driving
  useEffect(() => {
    const onHide = () => { if (document.hidden && timer.current) stop(); };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("blur", onHide);
    return () => { document.removeEventListener("visibilitychange", onHide); window.removeEventListener("blur", onHide); };
  }); // eslint-disable-line react-hooks/exhaustive-deps

  return { active, start, stop };
}

function HoldButton({ id, hold, l, r, disabled, className = "", children, title }) {
  const press = (e) => {
    e.preventDefault();
    if (disabled) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    hold.start(id, typeof l === "function" ? l() : l, typeof r === "function" ? r() : r);
  };
  const release = () => { if (hold.active === id) hold.stop(); };
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      className={`${className} ${hold.active === id ? "is-active" : ""}`}
      disabled={disabled}
      onPointerDown={press}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
    </button>
  );
}

const KEYS = {
  KeyW: { id: "fwd", l: 1, r: 1 }, ArrowUp: { id: "fwd", l: 1, r: 1 },
  KeyS: { id: "back", l: -1, r: -1 }, ArrowDown: { id: "back", l: -1, r: -1 },
  KeyA: { id: "left", l: -1, r: 1 }, ArrowLeft: { id: "left", l: -1, r: 1 },
  KeyD: { id: "right", l: 1, r: -1 }, ArrowRight: { id: "right", l: 1, r: -1 },
};

const TUNING_FIELDS = [
  { key: "kp", label: "Kp — Response", hint: "0 – 120", step: 0.5, float: true },
  { key: "kd", label: "Kd — Damping", hint: "0 – 120", step: 0.5, float: true },
  { key: "normalSpeed", label: "Tour Speed", hint: "60 – 255", step: 5 },
  { key: "safeSpeed", label: "Power-Saving Speed", hint: "50 – 200", step: 5 },
  { key: "turnSpeed", label: "Turning Speed", hint: "60 – 255", step: 5 },
  { key: "turn180Ms", label: "180° Turn Time (ms)", hint: "200 – 5000", step: 25 },
  { key: "obstacleStopCm", label: "Obstacle Stop (cm)", hint: "5 – 100", step: 1, float: true },
];
const TUNING_DEFAULTS = { kp: 28, kd: 14, normalSpeed: 190, safeSpeed: 120, turnSpeed: 150, turn180Ms: 1200, obstacleStopCm: 20, irBlackIsHigh: true };
const MOTOR_DEFAULTS = { invertLeft: false, invertRight: false, swapSides: false, brakeOnStop: false, leftScale: 100, rightScale: 100, minPwm: 0 };

function pickTuning(t = {}) {
  const out = { ...TUNING_DEFAULTS };
  Object.keys(out).forEach((k) => { if (t[k] != null) out[k] = t[k]; });
  return out;
}
function pickMotor(m = {}) {
  return {
    invertLeft: !!m.invertLeft, invertRight: !!m.invertRight, swapSides: !!m.swapSides, brakeOnStop: !!m.brakeOnStop,
    leftScale: m.leftScale ?? 100, rightScale: m.rightScale ?? 100, minPwm: m.minPwm ?? 0,
  };
}

// ─── the panel ──────────────────────────────────────────────────────
export default function RobotControlPanel({ robotId }) {
  const { connected, data, latency, updatedAt, apiUrl, drive, command, tune, motorConfig } = useRobotControl(robotId);
  const d = data || {};
  const off = !connected;

  // logs
  const [manualLog, setManualLog] = useState({ text: "Hold a direction to move — release and the robot stops at once", ok: true });
  const [cmdLog, setCmdLog] = useState({ text: "No command sent yet", ok: true, busy: null });
  const [tuneLog, setTuneLog] = useState({ text: "Values apply live — no firmware upload needed", ok: true, badge: "SYNCED" });
  const [motorLog, setMotorLog] = useState({ text: "Fix motor directions and balance without re-flashing", ok: true, badge: "SYNCED" });

  // manual drive
  const [speed, setSpeed] = useState(170);
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const [customL, setCustomL] = useState(0);
  const [customR, setCustomR] = useState(-200);
  const hold = useHoldDrive(drive, !off, (text, ok) => setManualLog({ text, ok }));
  const sp = (k) => () => k * speedRef.current;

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
  useEffect(() => {
    const isTyping = (t) => ["INPUT", "SELECT", "TEXTAREA"].includes(t?.tagName) || t?.isContentEditable;
    const down = (e) => {
      if (off || isTyping(e.target)) return;
      if (e.code === "Space") { e.preventDefault(); keyRef.current = null; hold.stop("force"); return; }
      const k = KEYS[e.code];
      if (!k || e.repeat || keyRef.current === e.code) return;
      e.preventDefault();
      keyRef.current = e.code;
      hold.start(k.id, k.l * speedRef.current, k.r * speedRef.current);
    };
    const up = (e) => { if (keyRef.current === e.code) { keyRef.current = null; hold.stop(); } };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, [off, hold]);

  const runCommand = async (cmd) => {
    setCmdLog({ text: `Sending ${cmd}…`, ok: true, busy: cmd });
    const res = await command(cmd);
    setCmdLog({
      text: res.ok ? `${cmd} → ${JSON.stringify(res.data)}` : `${cmd} failed: ${res.error || "robot refused"}`,
      ok: res.ok, busy: null, last: cmd,
    });
  };

  const sendTuning = async (save) => {
    const payload = { save };
    TUNING_FIELDS.forEach(({ key, float }) => {
      const v = float ? parseFloat(tuning[key]) : parseInt(tuning[key], 10);
      if (Number.isFinite(v)) payload[key] = v;
    });
    payload.irBlackIsHigh = tuning.irBlackIsHigh === true || tuning.irBlackIsHigh === "true";
    setTuneLog({ text: "Updating…", ok: true, badge: "UPDATING" });
    const res = await tune(payload);
    setTuneLog(res.ok
      ? { text: `Kp=${payload.kp} · Kd=${payload.kd} · Speed=${payload.normalSpeed} · IR black=${payload.irBlackIsHigh}`, ok: true, badge: res.data?.saved ? "SAVED · FLASH" : "APPLIED · RAM" }
      : { text: `Tuning failed: ${res.error}`, ok: false, badge: "ERROR" });
  };

  const sendMotor = async (save) => {
    const payload = {
      ...motor,
      leftScale: parseInt(motor.leftScale, 10) || 100,
      rightScale: parseInt(motor.rightScale, 10) || 100,
      minPwm: parseInt(motor.minPwm, 10) || 0,
      save,
    };
    setMotorLog({ text: "Updating…", ok: true, badge: "UPDATING" });
    const res = await motorConfig(payload);
    const r = res.data || {};
    setMotorLog(res.ok
      ? { text: `InvL=${r.invertLeft ?? payload.invertLeft} · InvR=${r.invertRight ?? payload.invertRight} · Swap=${r.swapSides ?? payload.swapSides} · Scale=${r.leftScale ?? payload.leftScale}%/${r.rightScale ?? payload.rightScale}% · MinPWM=${r.minPwm ?? payload.minPwm}`, ok: true, badge: r.saved ? "SAVED · FLASH" : "APPLIED · RAM" }
      : { text: `Motor config failed: ${res.error}`, ok: false, badge: "ERROR" });
  };

  // derived telemetry
  const st = ROBOT_STATES[d.state] || { label: off ? "Offline" : d.state || "—", ar: off ? "غير متصل" : "", tone: off ? "muted" : "gold" };
  const mode = ROBOT_MODES[d.mode] || { label: d.mode || "—", tone: "muted" };
  const power = POWER_MODES[d.powerMode] || { label: d.powerMode || "—", tone: "muted" };
  const b = d.battery || {};
  const pct = Number(b.percent ?? 0);
  const volt = Number(b.voltage ?? 0);
  const curr = Number(b.current ?? 0);
  const battTone = pct <= 10 ? "red" : pct <= 20 ? "amber" : "green";
  const obsLimit = Number(d.tuning?.obstacleStopCm ?? 20);
  const dist = Number(d.distanceCm ?? 0);
  const blocked = connected && dist < obsLimit;
  const m = d.motor || {};
  const ir = Array.isArray(d.ir) ? d.ir : [0, 0, 0, 0, 0];

  const commands = [
    { cmd: "AUTO", label: "Start Autonomous Tour", ar: "بدء الجولة الذاتية", icon: <LuRoute />, tone: "green" },
    { cmd: "RESUME", label: "Resume Tour", ar: "استئناف الجولة", icon: <LuPlay />, tone: "green" },
    { cmd: "AUDIO_DONE", label: "Explanation Finished", ar: "انتهى الشرح — أكمل", icon: <LuMessageCircle />, tone: "gold" },
    { cmd: "RETURN_CHARGE", label: "Return to Charge", ar: "العودة لمحطة الشحن", icon: <LuZap />, tone: "amber" },
    { cmd: "MANUAL", label: "Take Manual Control", ar: "تفعيل القيادة اليدوية", icon: <LuHand />, tone: "purple" },
    { cmd: "RESET_BATTERY", label: "Reset Battery to 100%", ar: "إعادة ضبط البطارية", icon: <LuBatteryFull />, tone: "gold" },
    { cmd: "E_STOP", label: "Emergency Stop", ar: "إيقاف طارئ", icon: <LuOctagon />, tone: "red", wide: true },
  ];

  return (
    <div className={`arc ${off ? "arc--offline" : ""}`}>
      {/* ── connection strip ── */}
      <div className="arc-strip">
        <span className={`arc-strip__dot ${connected ? "is-on" : ""}`} />
        <LuWifi className="arc-strip__icon" />
        <span className="arc-strip__url">{apiUrl || "No robot address set"}</span>
        <span className="arc-strip__sep">𓋹</span>
        <span>{connected ? `Connected · ${latency ?? "—"} ms` : "Waiting for the robot…"}</span>
        <span className="arc-strip__time">{updatedAt ? new Date(updatedAt).toLocaleTimeString() : "—"}</span>
      </div>

      {/* ── status tablets ── */}
      <div className="arc-tablets">
        <Panel icon={<LuCompass />} title="Robot State" ar="حالة الروبوت" badge={<Seal tone={mode.tone}>{mode.label}</Seal>}>
          <p className={`arc-big arc-tone--${st.tone}`}>{st.label}</p>
          {st.ar && <p className="arc-ar" dir="rtl">{st.ar}</p>}
          <div className="arc-row">
            <span>Direction <strong>{d.direction ?? "—"}</strong></span>
            <span>Speed <strong>{d.speed ?? "—"}</strong></span>
          </div>
          <code className="arc-code">{d.state || "—"}</code>
        </Panel>

        <Panel icon={<LuBatteryFull />} title="Battery · 4S LiPo" ar="البطارية" badge={<Seal tone={power.tone}>{power.label}</Seal>}>
          <p className={`arc-big arc-tone--${connected ? battTone : "muted"}`}>{connected ? `${pct}%` : "--%"}</p>
          <div className="arc-bar"><div className={`arc-bar__fill arc-bar__fill--${battTone}`} style={{ width: `${connected ? Math.max(0, Math.min(100, pct)) : 0}%` }} /></div>
          <div className="arc-row">
            <span><strong>{connected ? volt.toFixed(2) : "--"}</strong> V</span>
            <span>{connected ? (curr < 0 ? `Charging ${Math.abs(curr).toFixed(2)} A` : `Drawing ${curr.toFixed(2)} A`) : "-- A"}</span>
          </div>
          <div className="arc-row">
            <span>Power <strong>{connected ? (volt * curr).toFixed(1) : "--"}</strong> W</span>
            <span>Sensor {b.sensorOk == null ? "—" : b.sensorOk ? <strong className="arc-tone--green">OK</strong> : <strong className="arc-tone--red">FAULT</strong>}</span>
          </div>
        </Panel>

        <Panel icon={<LuRadar />} title="Path Ahead" ar="المسافة الأمامية" badge={<Seal tone={!connected ? "muted" : blocked ? "red" : "green"}>{!connected ? "—" : blocked ? "Obstacle" : "Clear"}</Seal>}>
          <p className={`arc-big arc-tone--${!connected ? "muted" : blocked ? "red" : "gold"}`}>{connected ? `${dist.toFixed(1)} cm` : "-- cm"}</p>
          <div className="arc-bar"><div className={`arc-bar__fill arc-bar__fill--${blocked ? "red" : "gold"}`} style={{ width: `${connected ? Math.max(0, Math.min(100, (dist / 200) * 100)) : 0}%` }} /></div>
          <div className="arc-row">
            <span>Stops at <strong>{obsLimit} cm</strong></span>
            <span>{!connected ? "—" : blocked ? "Something is in the way!" : "The way is safe"}</span>
          </div>
        </Panel>

        <Panel icon={<LuCpu />} title="Control Loop · Core 1" ar="أداء المتحكم" badge={<Seal tone="gold">{HARDWARE_MODES[d.hardwareMode] || d.hardwareMode || "—"}</Seal>}>
          <p className="arc-big arc-tone--gold">{connected ? `${d.controlLoopUs ?? 0} µs` : "-- µs"}</p>
          <div className="arc-row">
            <span>Artifacts visited <strong>{d.artifacts ?? 0}</strong></span>
            <span>Latency <strong>{latency ?? "—"} ms</strong></span>
          </div>
        </Panel>
      </div>

      {/* ── manual drive ── */}
      <Panel icon={<LuKeyboard />} title="Manual Drive & Motor Tests" ar="القيادة اليدوية واختبار المواتير"
        badge={<Seal tone="purple">Deadman 600 ms</Seal>} className="arc-wide">
        <div className="arc-drive">
          <div className="arc-dpad">
            <HoldButton id="fwd" hold={hold} l={sp(1)} r={sp(1)} disabled={off} className="arc-dpad__btn arc-dpad__btn--up" title="Forward (W / ↑)">▲<small>W</small></HoldButton>
            <HoldButton id="left" hold={hold} l={sp(-1)} r={sp(1)} disabled={off} className="arc-dpad__btn arc-dpad__btn--left" title="Turn left (A / ←)">◀<small>A</small></HoldButton>
            <button type="button" className="arc-dpad__btn arc-dpad__btn--stop" disabled={off} onClick={() => { keyRef.current = null; hold.stop("force"); }} title="Stop (Space)">■<small>STOP</small></button>
            <HoldButton id="right" hold={hold} l={sp(1)} r={sp(-1)} disabled={off} className="arc-dpad__btn arc-dpad__btn--right" title="Turn right (D / →)">▶<small>D</small></HoldButton>
            <HoldButton id="back" hold={hold} l={sp(-1)} r={sp(-1)} disabled={off} className="arc-dpad__btn arc-dpad__btn--down" title="Backward (S / ↓)">▼<small>S</small></HoldButton>
          </div>

          <div className="arc-drive__side">
            <Field label="Manual speed (PWM)" hint={`${speed} / 255`}>
              <input type="range" className="arc-range" min="60" max="255" step="5" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} />
            </Field>

            <div className="arc-grid2">
              <HoldButton id="lf" hold={hold} l={sp(1)} r={0} disabled={off} className="arc-btn arc-btn--ghost" title="Left wheel forward">Left wheel · Forward</HoldButton>
              <HoldButton id="lb" hold={hold} l={sp(-1)} r={0} disabled={off} className="arc-btn arc-btn--ghost" title="Left wheel backward">Left wheel · Back</HoldButton>
              <HoldButton id="rf" hold={hold} l={0} r={sp(1)} disabled={off} className="arc-btn arc-btn--ghost" title="Right wheel forward">Right wheel · Forward</HoldButton>
              <HoldButton id="rb" hold={hold} l={0} r={sp(-1)} disabled={off} className="arc-btn arc-btn--ghost" title="Right wheel backward">Right wheel · Back</HoldButton>
            </div>

            <div className="arc-grid3">
              <Field label="Left PWM" hint="-255 … 255">
                <input className="arc-input" type="number" min="-255" max="255" step="5" value={customL} onChange={(e) => setCustomL(e.target.value)} />
              </Field>
              <Field label="Right PWM" hint="-255 … 255">
                <input className="arc-input" type="number" min="-255" max="255" step="5" value={customR} onChange={(e) => setCustomR(e.target.value)} />
              </Field>
              <HoldButton id="custom" hold={hold}
                l={() => Math.max(-255, Math.min(255, parseInt(customL, 10) || 0))}
                r={() => Math.max(-255, Math.min(255, parseInt(customR, 10) || 0))}
                disabled={off} className="arc-btn arc-btn--gold" title="Hold to run the custom test">Hold · Custom Test</HoldButton>
            </div>

            <code className="arc-pins">
              Pins Live → L(42/40/39): IN1={m.leftIn1 ?? 0} IN2={m.leftIn2 ?? 0} PWM={m.leftPwm ?? 0}
              {"  |  "}R(41/1/2): IN1={m.rightIn1 ?? 0} IN2={m.rightIn2 ?? 0} PWM={m.rightPwm ?? 0}
            </code>

            <div className="arc-grid2">
              <button type="button" className="arc-btn arc-btn--purple" disabled={off || !!cmdLog.busy} onClick={() => runCommand("MANUAL")}><LuHand /> Manual Mode</button>
              <button type="button" className="arc-btn arc-btn--green" disabled={off || !!cmdLog.busy} onClick={() => runCommand("AUTO")}><LuBot /> Back to Autonomous</button>
            </div>

            <p className={`arc-log ${manualLog.ok ? "" : "arc-log--err"}`}>{off ? "Robot is offline — controls are locked" : manualLog.text}</p>
          </div>
        </div>
      </Panel>

      {/* ── IR array + commands ── */}
      <div className="arc-split">
        <Panel icon={<LuScanLine />} title="Line Sensors · 5× IR" ar="حساسات تتبع الخط" badge={<span className="arc-muted">1 = line / mark</span>}>
          <div className="arc-ir">
            {ir.slice(0, 5).map((v, i) => (
              <div key={i} className={`arc-ir__node ${v === 1 ? "is-on" : ""}`}>
                <span className="arc-ir__eye" />
                <span className="arc-ir__label">IR {i + 1}</span>
                <strong>{v}</strong>
              </div>
            ))}
          </div>
          <p className="arc-log">Polarity: {d.tuning?.irBlackIsHigh == null ? "—" : d.tuning.irBlackIsHigh ? "black line = HIGH" : "white line / inverted = LOW"}</p>
        </Panel>

        <Panel icon={<LuSettings2 />} title="Tour Commands" ar="أوامر الجولة والنظام"
          badge={<Seal tone={cmdLog.busy ? "amber" : cmdLog.ok ? "green" : "red"}>{cmdLog.busy ? "Sending…" : cmdLog.last ? (cmdLog.ok ? "OK" : "Failed") : "Ready"}</Seal>}>
          <div className="arc-cmds">
            {commands.map((c) => (
              <button key={c.cmd} type="button" className={`arc-cmd arc-cmd--${c.tone} ${c.wide ? "arc-cmd--wide" : ""}`}
                disabled={off || !!cmdLog.busy} onClick={() => runCommand(c.cmd)} title={`POST /api/command · ${c.cmd}`}>
                <span className="arc-cmd__icon">{c.icon}</span>
                <span className="arc-cmd__text"><span>{c.label}</span><small dir="rtl">{c.ar}</small></span>
              </button>
            ))}
          </div>
          <p className={`arc-log ${cmdLog.ok ? "" : "arc-log--err"}`}>{cmdLog.text}</p>
        </Panel>
      </div>

      {/* ── motor config ── */}
      <Panel icon={<LuSlidersHorizontal />} title="Motor Drivers Setup" ar="إعدادات واتجاهات المواتير"
        badge={<Seal tone={motorLog.ok ? (motorLog.badge === "UPDATING" ? "amber" : "green") : "red"}>{motorLog.badge}</Seal>} className="arc-wide">
        <div className="arc-form">
          {[
            ["invertLeft", "Invert left side", ["Normal", "Inverted"]],
            ["invertRight", "Invert right side", ["Normal", "Inverted"]],
            ["swapSides", "Swap sides (L ↔ R)", ["Normal", "Swapped"]],
            ["brakeOnStop", "On stop", ["Coast (LOW/LOW)", "Active brake (HIGH/HIGH)"]],
          ].map(([k, label, opts]) => (
            <Field key={k} label={label} hint={k}>
              <select className="arc-input" value={String(motor[k])} onChange={(e) => setMotor({ ...motor, [k]: e.target.value === "true" })}>
                <option value="false">{opts[0]}</option>
                <option value="true">{opts[1]}</option>
              </select>
            </Field>
          ))}
          <Field label="Left power (%)" hint="50 – 100">
            <input className="arc-input" type="number" min="50" max="100" step="1" value={motor.leftScale} onChange={(e) => setMotor({ ...motor, leftScale: e.target.value })} />
          </Field>
          <Field label="Right power (%)" hint="50 – 100">
            <input className="arc-input" type="number" min="50" max="100" step="1" value={motor.rightScale} onChange={(e) => setMotor({ ...motor, rightScale: e.target.value })} />
          </Field>
          <Field label="Min PWM (friction)" hint="0 – 150">
            <input className="arc-input" type="number" min="0" max="150" step="5" value={motor.minPwm} onChange={(e) => setMotor({ ...motor, minPwm: e.target.value })} />
          </Field>
        </div>
        <div className="arc-actions">
          <button type="button" className="arc-btn arc-btn--gold" disabled={off} onClick={() => sendMotor(false)}><LuPlay /> Apply now (RAM)</button>
          <button type="button" className="arc-btn arc-btn--green" disabled={off} onClick={() => sendMotor(true)}><LuSave /> Apply & save (Flash)</button>
          <button type="button" className="arc-btn arc-btn--ghost" disabled={!data?.motor} onClick={() => setMotor(pickMotor(data.motor))}><LuRefreshCw /> Reload from robot</button>
          <span className={`arc-log ${motorLog.ok ? "" : "arc-log--err"}`}>{motorLog.text}</span>
        </div>
      </Panel>

      {/* ── live tuning ── */}
      <Panel icon={<LuGauge />} title="Live Tuning · PD & Speeds" ar="المعايرة الحية"
        badge={<Seal tone={tuneLog.ok ? (tuneLog.badge === "UPDATING" ? "amber" : "green") : "red"}>{tuneLog.badge}</Seal>} className="arc-wide">
        <div className="arc-form">
          {TUNING_FIELDS.map((f) => (
            <Field key={f.key} label={f.label} hint={f.hint}>
              <input className="arc-input" type="number" step={f.step} value={tuning[f.key]} onChange={(e) => setTuning({ ...tuning, [f.key]: e.target.value })} />
            </Field>
          ))}
          <Field label="IR sensor polarity" hint="irBlackIsHigh">
            <select className="arc-input" value={String(tuning.irBlackIsHigh)} onChange={(e) => setTuning({ ...tuning, irBlackIsHigh: e.target.value === "true" })}>
              <option value="true">Detects black (HIGH)</option>
              <option value="false">Detects white / inverted (LOW)</option>
            </select>
          </Field>
        </div>
        <div className="arc-actions">
          <button type="button" className="arc-btn arc-btn--gold" disabled={off} onClick={() => sendTuning(false)}><LuPlay /> Apply now (RAM)</button>
          <button type="button" className="arc-btn arc-btn--green" disabled={off} onClick={() => sendTuning(true)}><LuSave /> Apply & save (Flash)</button>
          <button type="button" className="arc-btn arc-btn--ghost" disabled={!data?.tuning} onClick={() => setTuning(pickTuning(data.tuning))}><LuRotateCcw /> Reload from robot</button>
          <span className={`arc-log ${tuneLog.ok ? "" : "arc-log--err"}`}>{tuneLog.text}</span>
        </div>
      </Panel>

      {/* ── raw JSON ── */}
      <Panel icon={<LuCode />} title="Raw Telemetry Scroll" ar="GET /api/telemetry" badge={<Seal tone="gold">{latency != null ? `${latency} ms` : "—"}</Seal>} className="arc-wide">
        <pre className="arc-json">{data ? JSON.stringify(data, null, 2) : "Waiting for the robot to answer…"}</pre>
      </Panel>
    </div>
  );
}
