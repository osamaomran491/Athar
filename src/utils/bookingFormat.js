// bookingFormat.js — small helpers shared by the Bookings page and the PDF export.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n) => String(n).padStart(2, "0");

/** true for "2026-12-05" (a date with no time of day) */
export const isDateOnly = (value) => typeof value === "string" && DATE_ONLY_RE.test(value.trim());

/**
 * Parse a booking date the way a person reads it.
 *  • "2026-12-05"          → Dec 5 in LOCAL time (new Date() would treat it as UTC → shows 2:00AM in Egypt)
 *  • "2026-12-05 13:00:00" → local time (no "Z" / offset means "as written")
 *  • "…T13:00:00Z" / "+02:00" → exact moment, shown in the viewer's local time
 */
export function parseBookingDate(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const str = String(value).trim();
  let d;
  if (DATE_ONLY_RE.test(str)) {
    const [y, m, day] = str.split("-").map(Number);
    d = new Date(y, m - 1, day);
  } else {
    d = new Date(str.replace(/^(\d{4}-\d{2}-\d{2})\s+(?=\d)/, "$1T"));
  }
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Date + separate time field ("13:00", "13:00:00" or "1:00 PM") → "2026-12-05T13:00:00" (local). */
export function combineDateAndTime(date, time) {
  if (!date) return date;
  const dateStr = String(date).trim().slice(0, 10);
  if (!DATE_ONLY_RE.test(dateStr)) return date;
  if (!time) {
    // exactly midnight with no separate time = the backend only knows the DAY → show just the date,
    // not a made-up "2:00AM" / "12:00AM"
    return /^\d{4}-\d{2}-\d{2}[T\s]00:00(:00(\.0+)?)?\s*(Z|[+-]00:?00)?$/i.test(String(date).trim()) ? dateStr : date;
  }
  const m = String(time).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?/);
  if (!m) return date;
  let h = Number(m[1]);
  const ap = m[4]?.toLowerCase();
  if (ap === "pm" && h < 12) h += 12;
  if (ap === "am" && h === 12) h = 0;
  return `${dateStr}T${pad(h)}:${m[2]}:${m[3] || "00"}`;
}

/** Value for <input type="datetime-local"> in LOCAL time (toISOString() would shift it to UTC). */
export function toLocalInput(value) {
  const d = parseBookingDate(value);
  if (!d) return "";
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const timeOf = (d) => {
  const h = d.getHours();
  return `${h % 12 || 12}:${pad(d.getMinutes())}${h >= 12 ? "PM" : "AM"}`;
};

/** "Oct 16, 10:00AM" (like the design). A date with no time is shown as just "Oct 16". */
export function formatDateTime(value) {
  const d = parseBookingDate(value);
  if (!d) return value ? String(value) : "—";
  const day = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return isDateOnly(value) ? day : `${day}, ${timeOf(d)}`;
}

/** Full date for the View popup: "Oct 16, 2026 · 10:00AM" */
export function formatFullDate(value) {
  const d = parseBookingDate(value);
  if (!d) return value ? String(value) : "—";
  const day = `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
  return isDateOnly(value) ? day : `${day} · ${timeOf(d)}`;
}

/** Booking ID — plain number, no prefix. */
export const formatId = (id) => `${id}`;

/** Payment methods a visitor can choose. */
export const PAYMENT_METHODS = [
  { value: "cash", label: "Cash" },
  { value: "visa", label: "Visa" },
  { value: "wallet", label: "Wallet" },
  { value: "apple_pay", label: "Apple Pay" },
  { value: "instapay", label: "InstaPay" },  
];
export const PAYMENT_LABELS = Object.fromEntries(PAYMENT_METHODS.map((m) => [m.value, m.label]));

export const STATUS_LABELS = { confirmed: "Confirmed", pending: "Pending", cancelled: "Cancelled" };

/** "createdAt" -> "Created At" */
export const humanizeKey = (key) =>
  key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").replace(/^./, (c) => c.toUpperCase()).replace(/\bId\b/, "ID");