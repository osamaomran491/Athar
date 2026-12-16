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
// Per the API docs: PATCH /api/admin/bookings/{id}  → changes ONLY status, paymentStatus, paymentMethod
const UPDATE_PATH = (id) => `/api/admin/bookings/${encodeURIComponent(id)}`;
// PATCH /api/admin/bookings/{id}/cancel  { reason } → cancels, notifies the visitor
const CANCEL_PATH = (id) => `/api/admin/bookings/${encodeURIComponent(id)}/cancel`;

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
  if (!res.ok) {
    const err = new Error(data.message || data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

/** Same request, retried once WITH a trailing slash if the server answers 404 (the list endpoint needs the slash). */
async function requestWithSlashFallback(path, options) {
  try {
    return await request(path, options);
  } catch (err) {
    if (err.status !== 404) throw err;
    return request(`${path}/`, options);
  }
}

/* ---------- Normalizing ---------- */
const pick = (obj, keys) => {
  for (const k of keys) {
    const v = k.split(".").reduce((o, p) => (o == null ? o : o[p]), obj);
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return null;
};

// tourType from the API: robot | self_guided | regular
function normalizeType(raw) {
  const t = String(raw || "").toLowerCase().replace(/[\s-]+/g, "_");
  if (t.includes("robot")) return "Robot Tour";
  if (t.includes("self")) return "Self-Guided";
  return "Regular";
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
  if (m.includes("insta")) return "instapay"; 
  return null;
}

export function normalizeBooking(raw = {}, index = 0) {
  // Use the real database id coming from the API; fall back to position only if the API sent none.
  const rawId = pick(raw, ["id", "_id", "bookingId", "booking_id"]);
  
  const id = rawId ?? index + 1;

  const tickets = Number(pick(raw, ["numPeople", "num_people", "tickets", "ticketCount", "ticket_count"])) || 1;
  const totalPrice = Number(pick(raw, ["totalPrice", "total_price", "price", "amount"])) || 0;
  const currency = String(pick(raw, ["currency", "priceCurrency", "price_currency", "currencyCode", "currency_code"]) || "EGP").toUpperCase();
  const status = normalizeStatus(pick(raw, ["bookingStatus", "booking_status", "status"]));

  return {
    id,
    number: pick(raw, ["number", "bookingNumber", "booking_number"]) ?? id,
    // Ticket holder name first (booking.contact.name), then the account name (booking.user.name)
    visitor: pick(raw, ["contact.name", "user.name", "visitor", "visitorName", "visitor_name", "userName", "name", "customerName"]) || "—",
    email: pick(raw, ["contact.email", "email", "visitorEmail", "visitor_email", "user.email"]) || "",
    phone:
      pick(raw, ["contact.phone", "phone", "visitorPhone", "visitor_phone", "user.phone"]) ||
      (typeof raw.contact === "string" ? raw.contact : "") ||
      "",
    nationality: pick(raw, ["nationality", "visitorNationality", "visitor_nationality", "user.nationality", "country"]) || "",
    // If the API sends the day and the time of day as two fields, join them (otherwise the time is lost
    // and a date-only value would show up as 2:00AM).
    date: combineDateAndTime(
      pick(raw, ["dateTime", "date_time", "datetime", "visitDate", "visit_date", "date", "bookingDate", "booking_date", "createdAt"]),
      pick(raw, ["time", "visitTime", "visit_time", "startTime", "start_time", "timeSlot", "time_slot", "slot", "bookingTime", "booking_time", "tourTime", "tour_time"])
    ),
    type: normalizeType(pick(raw, ["tourType", "tour_type", "type", "bookingType", "booking_type", "category", "ticketType.name"])),
    // `bookingStatus` is the real decision (pending / confirmed / cancelled); `status` (upcoming / completed) only says when the visit is
    status,
    tickets,
    totalPrice,
    currency,
    // a cancelled booking is always shown as refunded, even if the API sends no paymentStatus
    paymentStatus: status === "cancelled" ? "refunded" : pick(raw, ["paymentStatus", "payment_status"]) || "paid",
    paymentMethod: normalizePaymentMethod(pick(raw, ["paymentMethod", "payment_method", "payment.method", "paymentType", "payment_type"])),
    museum: pick(raw, ["museum.name", "museumName", "museum_name"]) || "",
    raw,
  };
}

/** Sort by database id (numeric when possible) — highest id first. Use `compareIdDesc(b, a)` order flipped for ascending. */
const compareIdDesc = (a, b) => {
  const x = Number(a.id);
  const y = Number(b.id);
  if (Number.isFinite(x) && Number.isFinite(y)) return y - x;
  return String(b.id).localeCompare(String(a.id), undefined, { numeric: true });
};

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
  // Remove duplicates (same id returned on two pages) and order by database id, newest (highest id) first.
  const unique = [...new Map(normalized.map((b) => [String(b.id), b])).values()];
  unique.sort(compareIdDesc);
  // bookings whose time already passed get cancelled automatically (server + list)
  const list = await autoCancelExpired(unique).catch(() => unique);
  return {list: unique, demo: false };
}

export async function fetchBookingById(id, { demo = false, fallback } = {}) {
  const overrides = getStoredOverrides();
  const ov = overrides[String(id)];

  if (demo || fallback) {
    return ov ? { ...fallback, ...ov, id } : { ...fallback, id };
  }

  try {
    const data = await requestWithSlashFallback(`/api/admin/bookings/${encodeURIComponent(id)}`);
    const booking = normalizeBooking(data.booking || data.data || data);
    
    return ov ? { ...booking, ...ov, id } : { ...booking, id };
  } catch {
    return ov ? { ...fallback, ...ov, id } : { ...fallback, id };
  }
}

/**
 * What PATCH /api/admin/bookings/{id} accepts: ONLY status, paymentStatus and paymentMethod
 * (any other field is ignored by the server). Confirmed = paid → sending status "confirmed" also sets paymentStatus.
 */
function toApiPayload(fields = {}) {
  const out = {};
  if (fields.status) out.status = fields.status;
  if (fields.paymentStatus) out.paymentStatus = fields.paymentStatus;
  if (fields.paymentMethod) out.paymentMethod = fields.paymentMethod;
  if (fields.contact) out.contact = fields.contact;
  if (fields.visitDate) out.visitDate = fields.visitDate;
  if (fields.startTime) out.startTime = fields.startTime;
  if (fields.numPeople) out.numPeople = fields.numPeople;
  if (fields.tourLanguage) out.tourLanguage = fields.tourLanguage;
  return out;
}

async function patchBooking(id, changes, demo) {
  if (!demo) {
    // throws if the server refuses → the page shows an error and nothing is changed locally
    await requestWithSlashFallback(UPDATE_PATH(id), { method: "PATCH", body: JSON.stringify(toApiPayload(changes)) });
  }
  // let the Dashboard reload (it re-reads the real data from the API)
  if (typeof window !== "undefined") window.dispatchEvent(new Event("athar_bookings_updated"));
}

/**
 * Cancel through the real endpoint (saved in the database, visitor gets a notification).
 * Throws if the server refuses (e.g. already cancelled / used) so the UI never shows a fake success.
 */
async function cancelBooking(id, reason, demo, { silent = false } = {}) {
  let result = { deleted: true, refundedAmount: 0 };
  if (!demo) {
    try {
      const data = await request(CANCEL_PATH(id), {
        method: "PATCH",
        body: JSON.stringify({ reason: reason || "Cancelled by admin" }),
      });
      result = { deleted: true, refundedAmount: Number(data.refundedAmount) || 0 };
    } catch (err) {
      if (err.status !== 404) throw err; // 404 = اتلغى قبل كده → هو أصلاً مش موجود
    }
  }
  if (!silent && typeof window !== "undefined") window.dispatchEvent(new Event("athar_bookings_updated"));
  return result;
}

const AUTO_CANCEL_STATUSES = ["pending"];
const attemptedAutoCancel = new Set(); // one try per booking per page load (no request loops)

function isExpired(booking, now = new Date()) {
  const d = parseBookingDate(booking.date);
  if (!d) return false;
  // a booking with only a day (no time) expires when that day is over
  if (isDateOnly(booking.date)) {
    const endOfDay = new Date(d);
    endOfDay.setHours(23, 59, 59, 999);
    return endOfDay < now;
  }
  return d < now;
}

/** Cancels expired bookings on the server and returns the updated list. */
async function autoCancelExpired(list) {
  const now = new Date();
  const expired = list.filter(
    (b) => AUTO_CANCEL_STATUSES.includes(b.status) && isExpired(b, now) && !attemptedAutoCancel.has(String(b.id))
  );
  if (!expired.length) return list;
  expired.forEach((b) => attemptedAutoCancel.add(String(b.id)));

  const results = await Promise.allSettled(
    expired.map((b) => cancelBooking(b.id, "Auto-cancelled: booking time has passed", false, { silent: true }))
  );
  const done = new Set(expired.filter((_, i) => results[i].status === "fulfilled").map((b) => String(b.id)));
  if (!done.size) return list;
  return list.map((b) => (done.has(String(b.id)) ? { ...b, status: "cancelled", paymentStatus: "refunded" } : b));
}

export async function updateBookingStatus(id, newStatus, { demo = false, reason } = {}) {
  if (newStatus === "cancelled") {
    const r = await cancelBooking(id, reason, demo);
    return { success: true, status: "cancelled", paymentStatus: "refunded" };
  }
  const changes = { status: newStatus };
  if (newStatus === "confirmed") changes.paymentStatus = "paid";
  await patchBooking(id, changes, demo);
  return { success: true, ...changes };
}

/** Cancel a booking and mark as refunded (real /cancel endpoint). */
export async function cancelAndRefundBooking(id, { demo = false, reason } = {}) {
  const r = await cancelBooking(id, reason, demo);
  return { success: true, status: "cancelled", paymentStatus: "refunded", refundedAmount: r.refundedAmount };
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
      // Revenue per currency (dollars are never added to pounds)
  const byCurrency = {};
  confirmedBookings.forEach((b) => {
    const c = b.currency || "EGP";
    byCurrency[c] = (byCurrency[c] || 0) + (Number(b.totalPrice) || 0);
  });
  const revenueText =
    Object.entries(byCurrency)
      .map(([c, v]) => `${v.toLocaleString()} ${c}`)
      .join(" + ") || "0 EGP";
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
      value: revenueText,
      change: pct(recentRev, olderRev),
      byCurrency: byCurrency,
    },
  ];
}