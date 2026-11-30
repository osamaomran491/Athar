// robotsData.js — single robot + museum floor plan (taken from the_Ground.pdf, viewBox 1345×896)
export const ROBOT = { id: 1, name: "RoboGuide 01" };

// Robots shown on Robot Live Control + Dashboard. Each robot has its OWN ESP32 / WebSocket.
// A robot is Offline (no battery %) until its ESP32 connects. `wsUrl: null` = no ESP32 assigned yet,
// so it stays Offline and no connection is attempted.
//   RoboGuide 01 → VITE_ESP32_WS_URL    (default ws://192.168.4.1/ws)
//   RoboGuide 02 → VITE_ESP32_2_WS_URL  (put its address in .env when it is built)
export const ROBOTS = [
  { id: 1, name: "RoboGuide 01", wsUrl: import.meta.env.VITE_ESP32_WS_URL || "ws://192.168.4.1/ws" },
  { id: 2, name: "RoboGuide 02", wsUrl: import.meta.env.VITE_ESP32_2_WS_URL || null },
];

export const liveStatusLabels = {
  tour: "On Tour",
  paused: "Paused",
  returning: "Heading to Charge",
  charging: "Charging",
  offline: "Offline",
};

// Walls exactly as drawn in the PDF
export const WALLS = "M108,830 L108,522 L190,422 L540,422 L608,357 L935,355 L1005,432 L1004,885";
export const WALL_BOTTOM = "M50,831 L340,833"; // base of the charging dock (left side)
// grey squares in the PDF (exhibit Monuments) and black rectangles (artifact showcases)
export const Monuments = [
  { x: 168, y: 103, w: 168, h: 168, label: "Monument I" },
  { x: 651, y: 45, w: 168, h: 168, label: "Monument II" },
  { x: 1127, y: 393, w: 168, h: 168, label: "Monument III" },
];
export const SHOWCASES = [
  { x: 418, y: 359, w: 51, h: 34 },
  { x: 770, y: 299, w: 51, h: 34 },
  { x: 1044, y: 637, w: 34, h: 51 },
];

// Robot route (open track, NOT a loop). Starts at the charging dock on the LEFT and goes toward the RIGHT.
// The right end is the END of the track: the robot turns around there and comes back along the same track.
export const ROUTE = [
  { x: 170, y: 790, dock: true },
  { x: 170, y: 560 }, { x: 240, y: 485 }, { x: 560, y: 485 },
  { x: 630, y: 418 }, { x: 900, y: 418 }, { x: 955, y: 475 }, { x: 955, y: 790 },
];

// where the robot stops for a moment (next to each artifact showcase)
export const STOPS = [{ x: 955, y: 662 }, { x: 796, y: 418 }, { x: 443, y: 485 }];
export const STOP_SECONDS = 4;
