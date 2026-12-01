// BookingsChart.jsx — stacked bar chart of bookings per day (Museum / Robot Tour).
// Bookings are grouped by VISIT date. "7 days" / "30 days" look back from today, "Upcoming" looks ahead
// (so bookings made for future visits show up too).
// Takes the same `bookings` list the Dashboard already loads from the API (fetchBookings),
// so it needs no extra endpoint. Cancelled bookings are not counted.
import { useEffect, useMemo, useRef, useState } from "react";
import { parseBookingDate } from "../../utils/bookingFormat";
import "../../styles/bookingsChart.css";

const TABS = [
  { key: "all", label: "All Booking" },
  { key: "museum", label: "Museum Tickets" },
  { key: "robot", label: "Robot Tours" },
];
const RANGES = [
  { key: 7, label: "7 days", span: "Last 7 days" },
  { key: 30, label: "30 days", span: "Last 30 days" },
  { key: "next", label: "Upcoming", span: "Next 30 days" },
];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const H = 250;
const PAD = { top: 14, right: 12, bottom: 30, left: 34 };

const dayKey = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

function buildDays(bookings, range) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = [];
  const index = {};
  // past ranges end today; "next" starts today and goes 30 days ahead
  const offsets = range === "next"
    ? Array.from({ length: 31 }, (_, i) => i)
    : Array.from({ length: range }, (_, i) => -(range - 1 - i));
  for (const off of offsets) {
    const d = new Date(today);
    d.setDate(today.getDate() + off);
    const day = { date: d, label: `${MONTHS[d.getMonth()]} ${d.getDate()}`, museum: 0, robot: 0 };
    index[dayKey(d)] = day;
    days.push(day);
  }
  bookings.forEach((b) => {
    if (b.status === "cancelled") return;
    const d = parseBookingDate(b.date);
    if (!d) return;
    const day = index[dayKey(d)];
    if (!day) return;
    if (b.type === "Robot Tour") day.robot += 1;
    else day.museum += 1;
  });
  return days;
}

// 0, 2, 4, 6 … nice integer ticks
function niceTicks(max) {
  const top = Math.max(max, 4);
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((s) => top / s <= 5) || 1000;
  const end = Math.ceil(top / step) * step;
  const ticks = [];
  for (let v = 0; v <= end; v += step) ticks.push(v);
  return ticks;
}

export default function BookingsChart({ bookings = [], className = "", style }) {
  const [tab, setTab] = useState("all");
  const [range, setRange] = useState(7);
  const [hover, setHover] = useState(null);
  const [width, setWidth] = useState(640);
  const boxRef = useRef(null);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const days = useMemo(() => buildDays(bookings, range), [bookings, range]);
  const showM = tab !== "robot";
  const showR = tab !== "museum";
  const totals = days.map((d) => (showM ? d.museum : 0) + (showR ? d.robot : 0));
  const total = totals.reduce((a, b) => a + b, 0);
  const ticks = niceTicks(Math.max(...totals, 0));
  const yMax = ticks[ticks.length - 1];

  const plotW = width - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const slot = plotW / days.length;
  const barW = Math.min(30, slot * 0.58);
  const y = (v) => PAD.top + plotH - (v / yMax) * plotH;
  const labelEvery = days.length <= 7 ? 1 : 5;
  const spanLabel = RANGES.find((r) => r.key === range)?.span;

  return (
    <section className={`glass-card bchart ${className}`} style={style}>
      <header className="bchart__head">
        <div>
          <h2 className="bchart__title">Bookings Overview</h2>
          <p className="bchart__sub">{spanLabel} · {total} booking{total === 1 ? "" : "s"}</p>
        </div>
        <div className="bchart__range" role="group" aria-label="Date range">
          {RANGES.map((r) => (
            <button key={r.key} type="button" className={`bchart__chip ${range === r.key ? "is-on" : ""}`} onClick={() => setRange(r.key)}>
              {r.label}
            </button>
          ))}
        </div>
      </header>

      <div className="bchart__legend">
        {showM && <span><i className="bchart__sw bchart__sw--museum" />Museum</span>}
        {showR && <span><i className="bchart__sw bchart__sw--robot" />Robot Tour</span>}
      </div>

      <div className="bchart__plot" ref={boxRef}>
        <svg width={width} height={H} role="img" aria-label="Bookings per day">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} className="bchart__grid" />
              <text x={PAD.left - 8} y={y(t) + 4} textAnchor="end" className="bchart__tick">{t}</text>
            </g>
          ))}

          {days.map((d, i) => {
            const cx = PAD.left + slot * i + slot / 2;
            const m = showM ? d.museum : 0;
            const r = showR ? d.robot : 0;
            const hM = (m / yMax) * plotH;
            const hR = (r / yMax) * plotH;
            return (
              <g key={d.label} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                <rect x={PAD.left + slot * i} y={PAD.top} width={slot} height={plotH} fill="transparent" />
                {hover === i && <rect x={PAD.left + slot * i + 2} y={PAD.top} width={slot - 4} height={plotH} className="bchart__hover" rx="8" />}
                {m > 0 && <rect x={cx - barW / 2} y={y(0) - hM} width={barW} height={Math.max(hM - (r > 0 ? 1 : 0), 0)} rx="4" className="bchart__bar bchart__bar--museum" />}
                {r > 0 && <rect x={cx - barW / 2} y={y(0) - hM - hR} width={barW} height={hR} rx="4" className="bchart__bar bchart__bar--robot" />}
                {(i % labelEvery === 0 || i === days.length - 1) && (
                  <text x={cx} y={H - 9} textAnchor="middle" className="bchart__tick">{d.label}</text>
                )}
              </g>
            );
          })}

          {hover !== null && (() => {
            const d = days[hover];
            const cx = PAD.left + slot * hover + slot / 2;
            const lines = [d.label];
            if (showM) lines.push(`Museum: ${d.museum}`);
            if (showR) lines.push(`Robot Tour: ${d.robot}`);
            const w = 118;
            const x = Math.min(Math.max(cx - w / 2, 2), width - w - 2);
            return (
              <g className="bchart__tip" pointerEvents="none">
                <rect x={x} y={2} width={w} height={12 + lines.length * 16} rx="8" />
                {lines.map((t, k) => (
                  <text key={t} x={x + 10} y={20 + k * 16} className={k === 0 ? "bchart__tip-title" : ""}>{t}</text>
                ))}
              </g>
            );
          })()}
        </svg>
        {total === 0 && <p className="bchart__empty">No bookings in this period.</p>}
      </div>

      <div className="bchart__tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key}
            className={`bchart__tab ${tab === t.key ? "is-on" : ""}`} onClick={() => setTab(t.key)}>
            {t.label}
          </button>
        ))}
      </div>
    </section>
  );
}
