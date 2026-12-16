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
  const markerRef = useRef(null);
  // move the map marker every frame without re-rendering React
  useEffect(
    () => store.onFrame((p) => markerRef.current?.setAttribute("transform", `translate(${p.x} ${p.y})`)),
    [store]
  );
  return {
    ...state,
    markerRef,
    pause: store.pause,
    play: store.play,
    charge: store.charge,
    drive: store.drive,
  };
}
