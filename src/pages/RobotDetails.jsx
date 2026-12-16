// src/pages/RobotDetails.jsx — Route: /robots/:id
// Opened from the robot card on Robot Live Control (only while the robot is online).
// Full control of the robot over its ESP32 API: telemetry, manual drive, commands, motor setup, live tuning.
import { useNavigate, useParams } from "react-router-dom";
import { LuArrowLeft } from "react-icons/lu";
import DashboardPage from "../components/dashboard/DashboardPage";
import RobotControlPanel from "../components/robots/RobotControlPanel";
import { ROBOTS } from "../data/robotsData";

export default function RobotDetails() {
  const navigate = useNavigate();
  const { id } = useParams();
  const robot = ROBOTS.find((r) => String(r.id) === String(id)) || ROBOTS[0];

  return (
    <DashboardPage title={robot.name}>
      <div className="rlc" style={{ padding: 0 }}>
        <button
          type="button"
          onClick={() => navigate("/robots")}
          className="rlc-card__status"
          style={{ marginBottom: 18, display: "inline-flex", cursor: "pointer", fontSize: 15 }}
        >
          <LuArrowLeft /> Back to Robots
        </button>
        <RobotControlPanel robotId={robot.id} />
      </div>
    </DashboardPage>
  );
}
