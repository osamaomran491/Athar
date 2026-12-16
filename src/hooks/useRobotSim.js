import { useEffect, useRef, useSyncExternalStore } from "react";
import { getRobotStore } from "../data/robotStore";

// Live state of ONE robot (battery / status / connection) — for cards and lists.
export function useRobotState(id = 1) {
  const store = getRobotStore(id);
  const { status, battery } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const telemetry = useSyncExternalStore(store.subscribeTelemetry, store.getTelemetrySnapshot);
  return { status, battery, telemetry, connected: telemetry.connected };
}

// State + controls + map marker of ONE robot (the selected one on Robot Live Control).
export default function useRobotSim(id = 1) {
  const store = getRobotStore(id);
  const state = useRobotState(id);
  const markerRef = useRef(null); // the robot
  const headingRef = useRef(null); // the beam in front of it
  const trailRef = useRef(null); // the path it travelled
  // move the map marker every frame without re-rendering React
  useEffect(
    () => {
      let drawn = null;
      return store.onFrame((p) => {
        markerRef.current?.setAttribute("transform", `translate(${p.x} ${p.y})`);
        headingRef.current?.setAttribute("transform", `rotate(${p.heading})`);
        if (trailRef.current && drawn !== p.trail) {
          drawn = p.trail;
          trailRef.current.setAttribute("points", p.trail.map((t) => `${t.x.toFixed(1)},${t.y.toFixed(1)}`).join(" "));
        }
      });
    },
    [store]
  );
  return {
    ...state,
    markerRef,
    headingRef,
    trailRef,
    pause: store.pause,
    play: store.play,
    charge: store.charge,
    drive: store.drive,
  };
}

// Full GET /api/telemetry answer + every robot API action — for the robot control panel (/robots/:id).
export function useRobotControl(id = 1) {
  const store = getRobotStore(id);
  const state = useRobotState(id);
  const raw = useSyncExternalStore(store.subscribeRaw, store.getRaw);
  return {
    ...state,
    data: raw.data,
    latency: raw.latency,
    updatedAt: raw.at,
    apiUrl: store.apiUrl,
    drive: store.drive,
    command: store.command,
    tune: store.tune,
    motorConfig: store.motorConfig,
  };
}
