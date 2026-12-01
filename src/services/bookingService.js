// bookingService.js
// Talks to the backend for Bookings & Dashboard stats.
// Supports localStorage persistence so user actions (Accept, Reject, Edit, Cancel & Refund)
// survive page refresh and dynamically sync with the Dashboard!
import { getToken } from "./authService";
import { combineDateAndTime, parseBookingDate } from "../utils/bookingFormat";

const API_URL = import.meta.env.VITE_API_URL;
// Admin endpoint: returns ALL bookings (the old /api/bookings only returns the logged-in admin's own bookings).
// NOTE: keep the trailing slash — the backend expects /api/admin/bookings/
const BOOKINGS_BASE = "/api/admin/bookings/";
const LIST_PATH = BOOKINGS_BASE;
const DETAILS_PATH = (id) => `${BOOKINGS_BASE}${encodeURIComponent(id)}/`;
const UPDATE_PATH = (id) => `${BOOKINGS_BASE}${encodeURIComponent(id)}/`;

const BOOKINGS_STORAGE_KEY = "Athar_booking_overrides";

/* ---------- Local Storage Helpers ---------- */
export function getStoredOverrides() {
  try {
    return JSON.parse(localStorage.getItem(BOOKINGS_STORAGE_KEY)) || {};
  } catch {
    return {};
  }
}

export function saveStoredOverride(id, changes) {
  const overrides = getStoredOverrides();
  overrides[String(id)] = {
    ...(overrides[String(id)] || {}),
    ...changes,
    updatedAt: new Date().toISOString(),
  };
  localStorage.setItem(BOOKINGS_STORAGE_KEY, JSON.stringify(overrides));
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("athar_bookings_updated"));
  }
}

/* ---------- Request Helper ---------- */
async function request(path, options = {}) {
  const token = getToken();
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "ngrok-skip-browser-warning": "true",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || `Request failed (${res.status})`);
  return data;
}

/* ---------- Normalizing ---------- */
const pick = (obj, keys) => {
  for (const k of keys) {
    const v = k.split(".").reduce((o, p) => (o == null ? o : o[p]), obj);
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return null;
};

function normalizeType(raw) {
  const t = String(raw || "").toLowerCase();
  return t.includes("robot") || t.includes("tour") || t.includes("guide") ? "Robot Tour" : "Museum";
}

function normalizeStatus(raw) {
  const s = String(raw || "").toLowerCase();
  if (s.startsWith("confirm") || s === "accepted") return "confirmed";
  if (s.startsWith("cancel") || s === "rejected" || s === "refunded") return "cancelled";
  return "pending";
}

/** Any backend spelling -> "cash" | "visa" | "wallet" | "apple_pay" | null */
function normalizePaymentMethod(raw) {
  const m = String(raw || "").toLowerCase().replace(/[\s-]+/g, "_");
  if (!m) return null;
  if (m.includes("apple")) return "apple_pay";
  if (m.includes("visa") || m.includes("card")) return "visa";
  if (m.includes("wallet")) return "wallet";
  if (m.includes("cash")) return "cash";
  return null;
}
const text = (v) =>
  v == null ? "" :
  typeof v === "object" ? (v.name || v.fullName || v.title || v.email || JSON.stringify(v)) :
  String(v);
  const phoneText = (v) => {
  if (v && typeof v === "object") {
    return v.phone || v.mobile || v.phoneNumber || v.phone_number || v.number || v.tel || "";
  }
  return v == null ? "" : String(v);
};
export function normalizeBooking(raw = {}, index = 0) {
  // Use the real id coming from the API; fall back to position only if the API sent none.
  const rawId = pick(raw, ["id", "_id", "bookingId", "booking_id"]);
  const id = rawId ?? index + 1;

  const tickets = Number(pick(raw, ["numPeople", "num_people", "tickets", "ticketCount", "ticket_count"])) || 1;
  const totalPrice = Number(pick(raw, ["totalPrice", "total_price", "price", "amount"])) || 0;

  return {
    id,
    visitor: text(pick(raw, ["visitor", "visitorName", "visitor_name", "user.name", "userName", "name", "customerName"])) || "—",
    email: text(pick(raw, ["email", "visitorEmail", "visitor_email", "user.email"])),
    phone: phoneText(pick(raw, ["contact", "phone", "visitorPhone", "visitor_phone", "user.phone"])),
    nationality: text(pick(raw, ["nationality", "visitorNationality", "visitor_nationality", "user.nationality", "country"])),
    // If the API sends the day and the time of day as two fields, join them (otherwise the time is lost
    // and a date-only value would show up as 2:00AM).
    date: combineDateAndTime(
      pick(raw, ["dateTime", "date_time", "datetime", "visitDate", "visit_date", "date", "bookingDate", "booking_date", "createdAt"]),
      pick(raw, ["time", "visitTime", "visit_time", "startTime", "start_time", "timeSlot", "time_slot", "slot", "bookingTime", "booking_time", "tourTime", "tour_time"])
    ),
    type: normalizeType(pick(raw, ["tourType", "tour_type", "type", "bookingType", "booking_type", "category", "ticketType.name"])),
    // `bookingStatus` is the real decision (pending / confirmed / cancelled); `status` (upcoming / completed) only says when the visit is
    status: normalizeStatus(pick(raw, ["bookingStatus", "booking_status", "status"])),
    tickets,
    totalPrice,
    paymentStatus: text(pick(raw, ["paymentStatus", "payment_status"])) || "paid",
    paymentMethod: normalizePaymentMethod(pick(raw, ["paymentMethod", "payment_method", "payment.method", "paymentType", "payment_type"])),
    museum: text(pick(raw, ["museum.name", "museumName", "museum_name"])),
    raw,
  };
}

const toList = (data) => {
  const list = Array.isArray(data) ? data : data.bookings || data.data || data.items || data.results || [];
  return Array.isArray(list) ? list : [];
};

/* ---------- Apply Local Overrides ---------- */
function applyOverrides(list) {
  const overrides = getStoredOverrides();
  return list.map((item) => {
    const base = item;
    const ov = overrides[String(item.id)];
    if (!ov) return base;
    return {
      ...base,
      ...ov,
      raw: { ...(base.raw || {}), ...ov },
    };
  });
}

/* ---------- Public Booking API ---------- */
export async function fetchBookings() {
  // Data comes only from the API. An empty list is valid (table shows "No bookings found").
  // The API is paginated ({ bookings, page, limit, totalPages, total }) → read every page,
  // otherwise the table / cards / chart would only ever see the first 20 bookings.
  const first = await request(LIST_PATH);
  let rawList = toList(first);
  const totalPages = Math.min(Number(first?.totalPages) || 1, 100);
  if (totalPages > 1) {
    const rest = await Promise.all(
      Array.from({ length: totalPages - 1 }, (_, i) => request(`${LIST_PATH}?page=${i + 2}`))
    );
    rawList = rawList.concat(...rest.map(toList));
  }
  const normalized = rawList.map((item, idx) => normalizeBooking(item, idx));
  return { list: normalized, demo: false };
}

export async function fetchBookingById(id, { demo = false, fallback } = {}) {
  const overrides = getStoredOverrides();
  const ov = overrides[String(id)];

  if (demo || fallback) {
    return ov ? { ...fallback, ...ov, id } : { ...fallback, id };
  }

  try {
    const data = await request(DETAILS_PATH(id));
    const booking = normalizeBooking(data.booking || data.data || data);
    return ov ? { ...booking, ...ov, id } : { ...booking, id };
  } catch {
    return ov ? { ...fallback, ...ov, id } : { ...fallback, id };
  }
}

/** Update booking status (Accept / Reject / Cancel). */
/** Our field names -> the backend's field names (what PATCH /api/admin/bookings/<id>/ receives). */
function toApiPayload(fields = {}) {
  const rename = { status: "bookingStatus", tickets: "numPeople", phone: "contact" };
  const out = {};
  for (const [key, value] of Object.entries(fields)) {
    if (key === "date") {
      const d = parseBookingDate(value);
      if (d) {
        const p = (n) => String(n).padStart(2, "0");
        out.visitDate = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
        out.startTime = `${p(d.getHours())}:${p(d.getMinutes())}`;
      }
      continue;
    }
    // visitor name / email belong to the user account and the type to the ticket — not editable on a booking
    if (key === "visitor" || key === "email" || key === "type") continue;
    out[rename[key] || key] = value;
  }
  return out;
}

async function patchBooking(id, changes, demo) {
  if (!demo) {
    // throws if the server refuses → the page shows an error and nothing is changed locally
    await request(UPDATE_PATH(id), { method: "PATCH", body: JSON.stringify(toApiPayload(changes)) });
  }
  // let the Dashboard reload (it re-reads the real data from the API)
  if (typeof window !== "undefined") window.dispatchEvent(new Event("athar_bookings_updated"));
}

export async function updateBookingStatus(id, newStatus, { demo = false } = {}) {
  const changes = { status: newStatus };
  if (newStatus === "confirmed") changes.paymentStatus = "paid";
  else if (newStatus === "cancelled") changes.paymentStatus = "refunded";

  await patchBooking(id, changes, demo);
  return { success: true, ...changes };
}

/** Cancel a booking and mark as refunded. */
export async function cancelAndRefundBooking(id, { demo = false } = {}) {
  const changes = { status: "cancelled", paymentStatus: "refunded" };
  await patchBooking(id, changes, demo);
  return { success: true, ...changes };
}

/** Edit any details of a booking. */
export async function updateBookingFields(id, fields, { demo = false } = {}) {
  await patchBooking(id, fields, demo);
  return { success: true, ...fields };
}

/* ---------- Dashboard Calculation Helper ---------- */
export function calculateDashboardStats(bookings = []) {
  if (!bookings || bookings.length === 0) {
    return [
      { id: "visitors", label: "Total Visitors", value: "0", change: "+0%" },
      { id: "bookings", label: "Total Bookings", value: "0", change: "+0%" },
      { id: "revenue", label: "Revenue", value: "0 EGP", change: "+0%" },
    ];
  }

  // نحسب فقط الرحلات المؤكدة (Confirmed) وغير المسترجعة
  const confirmedBookings = bookings.filter(
    (b) => b.status === "confirmed" && b.paymentStatus !== "refunded"
  );

  // Visitors: عدد الزوار الفريدين للرحلات المؤكدة
  const uniqueVisitors = new Set(
    confirmedBookings.map((b) => b.visitor.trim().toLowerCase())
  ).size;

  // Total Bookings: إجمالي عدد الرحلات المؤكدة
  const totalConfirmed = confirmedBookings.length;

  // Revenue: مجموع مبالغ الرحلات المؤكدة فقط
  const revenue = confirmedBookings.reduce(
    (sum, b) => sum + (Number(b.totalPrice) || 0),
    0
  );

  // مقارنة النصف الأول بالنصف الثاني لحساب نسبة التغيير
  const half = Math.floor(confirmedBookings.length / 2);
  const recent = confirmedBookings.slice(0, half);
  const older = confirmedBookings.slice(half);

  const recentRev = recent.reduce((s, b) => s + (Number(b.totalPrice) || 0), 0);
  const olderRev = older.reduce((s, b) => s + (Number(b.totalPrice) || 0), 0);

  const pct = (r, o) => {
    if (o === 0) return r > 0 ? "+100%" : "+0%";
    const p = Math.round(((r - o) / o) * 100);
    return p >= 0 ? `+${p}%` : `${p}%`;
  };

  return [
    {
      id: "visitors",
      label: "Total Visitors",
      value: uniqueVisitors.toLocaleString(),
      change: pct(recent.length, older.length),
    },
    {
      id: "bookings",
      label: "Total Bookings",
      value: totalConfirmed.toLocaleString(),
      change: pct(recent.length, older.length),
    },
    {
      id: "revenue",
      label: "Revenue",
      value: `${revenue.toLocaleString()} EGP`,
      change: pct(recentRev, olderRev),
    },
  ];
}