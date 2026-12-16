// adminService.js — the dashboard endpoints (bookings are in bookingService.js):
//   GET /api/admin/stats           numbers for the Dashboard cards
//   GET /api/admin/robots          all robots with live status
//   GET /api/admin/robots/{id}     one robot: status + last 20 tours + last 50 tracking points
//   GET /api/bookings/countries    country list (Nationality / phone-code dropdowns) — public
//
// The API docs do not show the response bodies yet, so every mapper below accepts several spellings
// (like normalizeBooking does). When the backend sends the shape in docs/BACKEND_ENDPOINTS_REQUEST.md
// everything is picked up directly. Anything missing comes back as null → the page falls back to its own data.
import { getToken } from "./authService";

const API_URL = import.meta.env.VITE_API_URL;

async function request(path) {
  const token = getToken();
  const res = await fetch(`${API_URL}${path}`, {
    headers: {
      "Content-Type": "application/json",
      "ngrok-skip-browser-warning": "true",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

const pick = (obj, keys) => {
  for (const k of keys) {
    const v = k.split(".").reduce((o, p) => (o == null ? o : o[p]), obj);
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return null;
};
const unwrap = (data) => (data && (data.stats || data.data || data.robot || data)) || {};

/* ---------------- Stats ---------------- */
const fmtChange = (v) => {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return `${v >= 0 ? "+" : ""}${Math.round(v)}%`;
  const s = String(v).trim();
  return /^[+-]/.test(s) ? s : `+${s}`;
};

/** Returns { visitors, bookings, revenue } each { value, change } (null when the API did not send it), or null. */
export async function fetchAdminStats({ museumId } = {}) {
  const data = await request(`/api/admin/stats${museumId ? `?museumId=${encodeURIComponent(museumId)}` : ""}`);
  const s = unwrap(data);
  const num = (keys) => {
    const v = pick(s, keys);
    return v === null || Number.isNaN(Number(v)) ? null : Number(v);
  };
  const out = {
    visitors: {
      value: num(["totalVisitors", "visitors", "total_visitors", "visitorsCount"]),
      change: fmtChange(pick(s, ["visitorsChange", "visitors_change", "changes.visitors", "change.visitors", "visitorsGrowth"])),
    },
    bookings: {
      value: num(["totalBookings", "bookings", "total_bookings", "bookingsCount"]),
      change: fmtChange(pick(s, ["bookingsChange", "bookings_change", "changes.bookings", "change.bookings", "bookingsGrowth"])),
    },
        revenue: {
      value: num(["revenue", "totalRevenue", "total_revenue"]),
      change: fmtChange(pick(s, ["revenueChange", "revenue_change", "changes.revenue", "change.revenue", "revenueGrowth"])),
      currency: pick(s, ["currency", "revenueCurrency", "revenue_currency"]),
      byCurrency: pick(s, ["revenueByCurrency", "revenue_by_currency"]),
    },
  };
    return out.visitors.value === null && out.bookings.value === null && out.revenue.value === null && !out.revenue.byCurrency
    ? null
    : out;
}

/** Merge API numbers into the locally calculated cards (API wins; anything it did not send stays local). */
export function mergeStats(localCards, api) {
  if (!api) return localCards;
  return localCards.map((card) => {
    // الإيراد بيتحسب عندنا لكل عملة (السيرفر بيجمع الجنيه بس)، إلا لو السيرفر بعته مقسّم
    if (card.id === "revenue") {
      const by = api.revenue && api.revenue.byCurrency;
      if (by && typeof by === "object") {
        const text = Object.entries(by).map(([c, v]) => `${Number(v).toLocaleString()} ${c}`).join(" + ");
        return { ...card, value: text || card.value };
      }
      return card;
    }

    const a = api[card.id];
    if (!a || a.value === null) return card;
    return { ...card, value: a.value.toLocaleString(), change: a.change || card.change };
  });
}

/* ---------------- Robots ---------------- */
// -> "tour" | "paused" | "returning" | "charging" | "offline"  (the keys of liveStatusLabels)
function normalizeRobotStatus(raw) {
  const s = String(raw || "").toLowerCase();
  if (!s) return null;
  if (s.includes("off")) return "offline";
  if (s.includes("charg")) return "charging";
  if (s.includes("return") || s.includes("dock")) return "returning";
  if (s.includes("tour") || s.includes("mov") || s.includes("busy") || s.includes("active") || s.includes("run")) return "tour";
  return "paused"; // idle / standby / stopped / stall / paused
}

export function normalizeRobot(raw = {}) {
  const status = normalizeRobotStatus(pick(raw, ["status", "state", "liveStatus", "live_status", "robotStatus"]));
  const onlineFlag = pick(raw, ["online", "isOnline", "connected", "isConnected"]);
  let battery = pick(raw, ["battery", "batteryLevel", "battery_level", "batteryPercent", "battery_percent", "percent"]);
  if (battery && typeof battery === "object") battery = pick(battery, ["percent", "level", "value"]);
  battery = battery === null || Number.isNaN(Number(battery)) ? null : Math.max(0, Math.min(100, Math.round(Number(battery))));
  const online = onlineFlag !== null ? Boolean(onlineFlag) : status !== null && status !== "offline";
  return {
    id: pick(raw, ["id", "robotId", "robot_id", "_id"]),
    name: pick(raw, ["name", "robotName", "robot_name"]) || "",
    status: online ? status || "paused" : "offline",
    online,
    battery: online ? battery : null,
    raw,
  };
}

export async function fetchAdminRobots({ museumId } = {}) {
  const data = await request(`/api/admin/robots${museumId ? `?museumId=${encodeURIComponent(museumId)}` : ""}`);
  const list = Array.isArray(data) ? data : data.robots || data.data || data.items || [];
  return (Array.isArray(list) ? list : []).map(normalizeRobot).filter((r) => r.id !== null);
}

/** One robot + its last 20 tours + last 50 tracking points (not shown in the UI yet). */
export async function fetchAdminRobotById(id) {
  const data = await request(`/api/admin/robots/${encodeURIComponent(id)}`);
  const robot = normalizeRobot(data.robot || data.data || data);
  const tours = data.tours || data.lastTours || data.last_tours || [];
  const tracking = data.tracking || data.trackingPoints || data.tracking_points || data.points || [];
  return { robot, tours: Array.isArray(tours) ? tours : [], tracking: Array.isArray(tracking) ? tracking : [] };
}

/* ---------------- Countries (public, no token needed) ---------------- */
export async function fetchCountries() {
  const data = await request("/api/bookings/countries");
  const list = Array.isArray(data) ? data : data.countries || data.data || [];
  return Array.isArray(list) ? list : [];
}