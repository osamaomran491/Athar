import { useEffect, useRef, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { LuMapPin, LuTriangleAlert } from "react-icons/lu";
import DashboardLayout from "../components/layout/DashboardLayout";
import RobotMap from "../components/robots/RobotMap";
import { StatusCheckIcon, BatteryBoltIcon, PauseCircleIcon, BoltCircleIcon, PlayCircleIcon } from "../components/robots/RobotIcons";
import { ROBOTS, liveStatusLabels } from "../data/robotsData";
import useRobotSim, { useRobotState } from "../hooks/useRobotSim";
import useApiRobots from "../hooks/useApiRobots";
import { getSession, logout } from "../services/authService";

const MAP_ALERTS = {
  lost: "Robot left its path: the line sensors can't see the line.",
  off: "Robot is away from its path.",
  blocked: "Something is blocking the robot's path.",
};

function batteryLevel(p) { return p >= 60 ? "high" : p >= 20 ? "mid" : "low"; }

// One card per robot — each reads its OWN state (battery / status / ESP32 connection)
function RobotCard({ robot: r, apiRobot, selected, onSelect, onOpen, index }) {
  const local = useRobotState(r.id);
  // ESP32 connected to this browser wins; otherwise use what the server knows (GET /api/admin/robots)
  const live = local.connected ? local : apiRobot?.online ? apiRobot : null;
  const { status, battery } = live || local;
  const connected = !!live;
  const offline = !connected;
  const st = offline ? "offline" : status;
  const pct = battery ?? 0;
  const showPct = !offline && battery != null;
  const isCritical = showPct && pct <= 15 && st !== "charging";
  return (
    <article
      className={`rlc-card rlc-card--${st} ${selected ? "rlc-card--selected" : ""} ${isCritical ? "rlc-card--critical" : ""} reveal`}
      style={{ "--i": 1 + index * 0.2 }}
      role="button" tabIndex={0} aria-pressed={selected}
      onClick={onSelect}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(); } }}
    >
      <div className="rlc-card__body">
        <div className="rlc-card__top">
          <h2 className="rlc-card__name" style={{ display: "inline-flex", alignItems: "center", gap: "10px" }}>
            {r.name}
            <span
              className={`rlc-esp-dot ${connected ? "rlc-esp-dot--on" : "rlc-esp-dot--off"}`}
              title={connected ? "ESP32 Connected" : "ESP32 Offline"}
            />
          </h2>
        </div>

        <button type="button" className="rlc-card__status" disabled={offline} onClick={(e) => { e.stopPropagation(); onOpen(); }}>
          <StatusCheckIcon className="rlc-card__status-icon" />
          <span>{liveStatusLabels[st]}</span>
          {!offline && (
            <svg className="rlc-card__chevron" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="4,2 16,10 4,18" />
            </svg>
          )}
        </button>

        <div className={`rlc-card__battery rlc-card__battery--${showPct ? batteryLevel(pct) : "off"}`}>
          <BatteryBoltIcon className="rlc-card__battery-icon" />
          <div className="rlc-card__bar">
            <div className="rlc-card__fill" style={{ width: `${showPct ? pct : 0}%` }} />
          </div>
          <span className="rlc-card__pct">{showPct ? `${pct}%` : "--"}</span>
        </div>
      </div>
    </article>
  );
}

// One D-pad button: HOLD it to drive. The robot stops by itself 600 ms after the last command,
// so while the button is held we re-send every 250 ms, and we send a stop (0, 0) on release.
function DriveButton({ label, icon, left, right, disabled, drive, onResult }) {
  const timer = useRef(null);

  const send = async (l, r) => {
    const res = await drive(l, r);
    onResult(res.ok ? "" : res.error || "Command failed");
  };
  const release = () => {
    if (!timer.current) return;
    clearInterval(timer.current);
    timer.current = null;
    send(0, 0);
  };
  const press = (e) => {
    e.preventDefault();
    if (disabled || timer.current) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    send(left, right);
    timer.current = setInterval(() => send(left, right), 250);
  };

  // stop driving if the button gets disabled (robot went offline) or the page closes
  useEffect(() => { if (disabled) release(); }, [disabled]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => release(), []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <button
      type="button"
      className="rlc-btn"
      aria-label={label}
      title={label}
      disabled={disabled}
      onPointerDown={press}
      onPointerUp={release}
      onPointerCancel={release}
      onPointerLeave={release}
      onContextMenu={(e) => e.preventDefault()}
      style={{ justifyContent: "center", padding: 0, height: 56, fontSize: 22, touchAction: "none", userSelect: "none" }}
    >
      {icon}
    </button>
  );
}

export default function Robots() {
  const navigate = useNavigate();
  const session = getSession();
  const apiRobots = useApiRobots();

  const [selectedId, setSelectedId] = useState(ROBOTS[0].id);
  const selected = ROBOTS.find((r) => r.id === selectedId) || ROBOTS[0];
  // live state + controls + map marker of the SELECTED robot only
  const { status, telemetry, markerRef, headingRef, trailRef, pause, play, charge, drive, connected } = useRobotSim(selected.id);
  const [driveMsg, setDriveMsg] = useState("");
  const selOffline = !connected;
  const alert = selOffline ? null : telemetry.alert;

  if (!session) return <Navigate to="/login" replace />;

  const handleLogout = () => {
    logout();
    window.location.assign(`${import.meta.env.BASE_URL}login`);
  };

  const moving = status === "tour" || status === "returning";
  const controls = [
    { key: "pause", label: "Pause", icon: <PauseCircleIcon className="rlc-btn__icon" />, disabled: selOffline || !moving, onClick: pause },
    { key: "play", label: "Play", icon: <PlayCircleIcon className="rlc-btn__icon" />, disabled: selOffline || moving, onClick: play },
    { key: "charge", label: "Send to Charging", icon: <BoltCircleIcon className="rlc-btn__icon" />,
      disabled: selOffline || !(status === "tour" || status === "paused"), onClick: charge },
  ];

  return (
    <DashboardLayout userName={session.name || "Admin"} userPicture={session.picture} onLogout={handleLogout}>
      <div className="rlc">
        <header className="rlc__head reveal" style={{ "--i": 0 }}>
          <h1 className="rlc__title">Robot Live Control</h1>
          <p className="rlc__subtitle">Monitor and control your museum robots in real time</p>
        </header>

        <div className="rlc__grid">
          {ROBOTS.map((r, idx) => (
            <RobotCard
              key={r.id}
              robot={r}
              apiRobot={apiRobots[String(r.id)]}
              index={idx}
              selected={r.id === selected.id}
              onSelect={() => setSelectedId(r.id)}
              onOpen={() => navigate(`/robots/${r.id}`)}
            />
          ))}

          <section className="rlc-live rlc-panel reveal" style={{ "--i": 2 }}>
            <h2 className="rlc-panel__title rlc-live__title">
              <LuMapPin className="rlc-live__pin" /> Live Location
              <span className={`rlc-live__tag rlc-live__tag--${selOffline ? "offline" : status}`}>{selOffline ? liveStatusLabels.offline : liveStatusLabels[status]}</span>
            </h2>
            {alert && (
              <p className={`rlc-live__alert rlc-live__alert--${alert}`} role="alert">
                <LuTriangleAlert /> {MAP_ALERTS[alert]}
              </p>
            )}
            <div className="rlc-live__map">
              <RobotMap markerRef={markerRef} headingRef={headingRef} trailRef={trailRef} status={selOffline ? "offline" : status} alert={alert} hideRobot={selOffline} />
            </div>
            <p className="rlc-live__note">Estimated position from the robot's motors and line sensors. The beam shows where it is facing.</p>
          </section>

          <section className="rlc-controls rlc-panel reveal" style={{ "--i": 3 }}>
            <h2 className="rlc-panel__title">Robot Controls</h2>
            <p className="rlc-controls__who">{selected.name}{selOffline ? " · Offline" : ""}</p>
            <div className="rlc-controls__list">
              {controls.map((c) => (
                <button key={c.key} type="button" className="rlc-btn" disabled={c.disabled} onClick={c.onClick}>
                  {c.icon}<span>{c.label}</span>
                </button>
              ))}
            </div>

            <h3 className="rlc-controls__who" style={{ marginTop: 22 }}>Manual Drive</h3>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(3, 64px)",
                gridTemplateRows: "repeat(3, 56px)",
                gap: 8,
                justifyContent: "center",
                marginTop: 10,
              }}
            >
              <div style={{ gridArea: "1 / 2" }}>
                <DriveButton label="Forward" icon="▲" left={90} right={90} disabled={selOffline} drive={drive} onResult={setDriveMsg} />
              </div>
              <div style={{ gridArea: "2 / 1" }}>
                <DriveButton label="Turn left" icon="◀" left={-100} right={100} disabled={selOffline} drive={drive} onResult={setDriveMsg} />
              </div>
              <div style={{ gridArea: "2 / 2" }}>
                <DriveButton label="Stop" icon="■" left={0} right={0} disabled={selOffline} drive={drive} onResult={setDriveMsg} />
              </div>
              <div style={{ gridArea: "2 / 3" }}>
                <DriveButton label="Turn right" icon="▶" left={100} right={-100} disabled={selOffline} drive={drive} onResult={setDriveMsg} />
              </div>
              <div style={{ gridArea: "3 / 2" }}>
                <DriveButton label="Backward" icon="▼" left={-90} right={-90} disabled={selOffline} drive={drive} onResult={setDriveMsg} />
              </div>
            </div>
            <p className="rlc-controls__who" style={{ marginTop: 10, fontSize: 12, textAlign: "center" }}>
              {driveMsg || (selOffline ? "Robot is offline" : "Hold a button to move · press Play to go back to auto")}
            </p>
          </section>
        </div>
      </div>
    </DashboardLayout>
  );
}