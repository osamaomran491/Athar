import { useEffect, useState } from "react";
import { fetchAdminRobots } from "../services/adminService";

// Robots from GET /api/admin/robots, keyed by id. Re-read every 15 s.
// Used as the fallback when a robot's own ESP32 WebSocket is not connected to this browser.
export default function useApiRobots(intervalMs = 15000) {
  const [byId, setById] = useState({});

  useEffect(() => {
    let alive = true;
    const load = () =>
      fetchAdminRobots()
        .then((list) => alive && setById(Object.fromEntries(list.map((r) => [String(r.id), r]))))
        .catch(() => {}); // endpoint not reachable → keep what we have (ESP32 data still works)
    load();
    const t = setInterval(load, intervalMs);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [intervalMs]);

  return byId;
}