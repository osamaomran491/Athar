// robotsData.js — single robot + museum floor plan (taken from the_Ground.pdf, viewBox 1345×896)
export const ROBOT = { id: 1, name: "RoboGuide 01" };

// Robots shown on Robot Live Control + Dashboard. Each robot has its OWN controller (ESP32-S3) with its own HTTP API.
// A robot is Offline (no battery %) until its API answers. `apiUrl: null` = no robot assigned yet,
// so it stays Offline and no request is ever sent.
//   RoboGuide 01 → VITE_ROBOT_API_URL    (default http://192.168.4.1 — the robot's own Wi-Fi: ATHAR-ROBOT / 12345678)
//   RoboGuide 02 → VITE_ROBOT_2_API_URL  (put its address in .env when it is built)
export const ROBOTS = [
  { id: 1, name: "RoboGuide 01", apiUrl: import.meta.env.VITE_ROBOT_API_URL || "http://192.168.4.1" },
  { id: 2, name: "RoboGuide 02", apiUrl: import.meta.env.VITE_ROBOT_2_API_URL || null },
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

// ─── Robot API names (GET /api/telemetry) → museum-friendly labels ──────────
// state: what the robot is doing right now
export const ROBOT_STATES = {
  FOLLOWING:       { label: "Walking the Gallery Path", ar: "يسير على مسار القاعة", tone: "green" },
  STOP_ARTIFACT:   { label: "Arrived at an Artifact",   ar: "وصل إلى قطعة أثرية",  tone: "gold" },
  TURN_AUDIENCE:   { label: "Turning to Face Visitors", ar: "يلتفت نحو الزوار",     tone: "gold" },
  EXPLAINING:      { label: "Telling the Artifact's Story", ar: "يشرح القطعة الأثرية", tone: "gold" },
  WAITING_QA:      { label: "Awaiting Visitor Questions", ar: "في انتظار أسئلة الزوار", tone: "gold" },
  TURN_BACK:       { label: "Turning Back to the Path", ar: "يعود للمسار",          tone: "green" },
  CLEAR_LINE:      { label: "Leaving the Artifact",     ar: "يغادر القطعة الأثرية", tone: "green" },
  RETURN_UTURN:    { label: "Turning Toward the Dock",  ar: "يلتف نحو محطة الشحن",  tone: "amber" },
  RETURNING_START: { label: "Heading to Charge",        ar: "في طريقه للشحن",       tone: "amber" },
  CHARGING:        { label: "Charging at the Dock",     ar: "يشحن في المحطة",       tone: "amber" },
  BATTERY_DEAD:    { label: "Battery Depleted",         ar: "البطارية فارغة",       tone: "red" },
  E_STOP:          { label: "Emergency Stop",           ar: "إيقاف طارئ",           tone: "red" },
  MANUAL:          { label: "Manual Drive",             ar: "قيادة يدوية",          tone: "purple" },
};
// mode: who is driving
export const ROBOT_MODES = {
  AUTO:        { label: "Autonomous Tour", tone: "green" },
  MANUAL:      { label: "Manual Drive",    tone: "purple" },
  MANUAL_STOP: { label: "Manual · Halted", tone: "red" },
};
// powerMode: battery policy
export const POWER_MODES = {
  NORMAL:          { label: "Normal Power",       tone: "green" },
  SAFE_MODE:       { label: "Power Saving",       tone: "amber" },
  CRITICAL_RETURN: { label: "Critical · Returning to Charge", tone: "red" },
};
export const HARDWARE_MODES = { REAL_L298N: "Real Robot · L298N", WOKWI_SIM: "Wokwi Simulator" };
