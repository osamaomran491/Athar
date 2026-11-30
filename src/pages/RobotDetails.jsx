// src/pages/RobotDetails.jsx — Route: /robots/:id
import { useNavigate, useParams } from "react-router-dom";
import DashboardPage from "../components/dashboard/DashboardPage";
import { ROBOTS } from "../data/robotsData";
import useRobotSim from "../hooks/useRobotSim";

export default function RobotDetails() {
  const navigate = useNavigate();
  const { id } = useParams();
  const robot = ROBOTS.find((r) => String(r.id) === String(id)) || ROBOTS[0];
  const robotSim = useRobotSim(robot.id);

  const telemetry = robotSim.telemetry || { voltage: 0, current: 0, power: 0, charging: false };
  const connected = robotSim.connected || false;
  const val = (n, d) => (connected ? Number(n || 0).toFixed(d) : "--");

  return (
    <DashboardPage title={robot.name}>
      <div className="rlc" style={{ padding: "0" }}>
        
        {/* زر رجوع لصفحة التحكم */}
        <button 
          onClick={() => navigate("/robots")}
          className="rlc-card__status"
          style={{ marginBottom: "20px", display: "inline-flex", cursor: "pointer", fontSize: "15px" }}
        >
          ← Back to Robots
        </button>

        {/* الجزء اللي في صورتك بالظبط */}
        <section className="rlc-telemetry rlc-panel" style={{ marginTop: "10px" }}>
          <h2 className="rlc-panel__title" style={{ marginBottom: "16px", display: "flex", alignItems: "center", gap: "8px" }}>
            <span>⚡</span> Live Telemetry
          </h2>

          <div className="rlc-telemetry__grid">
            <div className="rlc-telemetry__item">
              <span className="rlc-telemetry__value">{val(telemetry.voltage, 2)}</span>
              <span className="rlc-telemetry__unit">VOLT</span>
            </div>

            <div className="rlc-telemetry__item">
              <span className="rlc-telemetry__value">{val(telemetry.current, 2)}</span>
              <span className="rlc-telemetry__unit">AMP</span>
            </div>

            <div className="rlc-telemetry__item">
              <span className="rlc-telemetry__value">{val(telemetry.power, 1)}</span>
              <span className="rlc-telemetry__unit">WATT</span>
            </div>

            <div className="rlc-telemetry__item" style={{ background: "transparent", border: "none" }}>
              <span className={`rlc-telemetry__badge ${telemetry.charging ? "rlc-telemetry__badge--charging" : ""}`}>
                {!connected ? "Offline" : telemetry.charging ? "⚡ Charging" : "🔋 Discharging"}
              </span>
            </div>
          </div>

          {!connected && (
            <p className="rlc-telemetry__hint" style={{ marginTop: "14px" }}>
              ⚠️ ESP32 offline — waiting for connection
            </p>
          )}
        </section>

      </div>
    </DashboardPage>
  );
}