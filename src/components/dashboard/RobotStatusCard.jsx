import { useNavigate } from "react-router-dom";
import { liveStatusLabels } from "../../data/robotsData";
import { useRobotState } from "../../hooks/useRobotSim";
import useApiRobots from "../../hooks/useApiRobots";

// One row per robot — each row reads its OWN state; a robot that is not connected is Offline with no battery %
function RobotRow({ robot, apiRobot, onOpen }) {
  const local = useRobotState(robot.id);
  // ESP32 connected to this browser wins; otherwise use what the server knows (GET /api/admin/robots)
  const live = local.connected ? local : apiRobot?.online ? apiRobot : null;
  const connected = !!live;
  const st = live ? live.status : "offline";
  const showPct = connected && live.battery != null;
  const pct = showPct ? live.battery : 0;

  return (
    <button className="robot-status-row" onClick={onOpen} type="button">
      <div className="robot-status-header">
        <span className="robot-status-name">
          {robot.name}
          <span
            className={`robot-esp-dot ${connected ? "robot-esp-dot--on" : "robot-esp-dot--off"}`}
            title={connected ? "ESP32 Connected" : "ESP32 Offline"}
          />
        </span>

        <span className={`robot-status-state ${st}`}>
          <span className="status-dot">●</span>
          {liveStatusLabels[st] || "Unknown"}
          <span className="robot-arrow">›</span>
        </span>
      </div>

      <div className="robot-battery-row">
        <span className={`battery-icon ${showPct ? "" : "battery-icon--off"}`}>▰</span>
        <div className="battery-track">
          <div className="battery-fill" style={{ width: `${pct}%` }} />
        </div>
        <span className="battery-value">{showPct ? `${pct}%` : "--"}</span>
      </div>
    </button>
  );
}

export default function RobotStatusCard({ robots, className = "", style }) {
  const navigate = useNavigate();
  const apiRobots = useApiRobots();

  return (
    <section className={`glass-card robot-panel ${className}`} style={style}>
      <h2 className="robot-panel__title">Robot Status</h2>

      <div className="robot-list">
        {robots.map((robot) => (
          <RobotRow key={robot.id} robot={robot} apiRobot={apiRobots[String(robot.id)]} onOpen={() => navigate("/robots")} />
        ))}
      </div>
    </section>
  );
}