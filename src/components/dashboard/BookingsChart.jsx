// BookingsChart.jsx — stacked bar chart of bookings per day (Regular / Self-Guided / Robot).
// Takes the same `bookings` list the Dashboard already loads from the API (fetchBookings),
// so it needs no extra endpoint. Cancelled bookings are not counted.
import { useEffect, useMemo, useRef, useState } from "react";
import { parseBookingDate } from "../../utils/bookingFormat";
import "../../styles/bookingsChart.css";

const TABS = [
  { key: "all", label: "All Booking" },
  { key: "regular", label: "Regular Ticket" },
  { key: "guided", label: "Self-Guided Ticket" },
  { key: "robot", label: "Ticket with Robot" },
];
// stack order (bottom -> top), legend / tooltip labels
const SERIES = [
  { key: "regular", label: "Regular" },
  { key: "guided", label: "Self-Guided" },
  { key: "robot", label: "Robot" },
];
// "Upcoming" looks FORWARD (today + the next UPCOMING_DAYS - 1 days) to see future bookings
const UPCOMING_DAYS = 30;
const RANGES = [
  { key: "7", label: "7 days", days: 7, upcoming: false },
  { key: "30", label: "30 days", days: 30, upcoming: false },
  { key: "upcoming", label: "Upcoming", days: UPCOMING_DAYS, upcoming: true },
];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const H = 250;
const PAD = { top: 14, right: 12, bottom: 30, left: 34 };

const dayKey = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

function buildDays(bookings, { days: count, upcoming }) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = [];
  const index = {};
  for (let i = 0; i < count; i++) {
    const d = new Date(today);
    // past ranges end today; "upcoming" starts today and goes forward
    d.setDate(today.getDate() + (upcoming ? i : i - (count - 1)));
    const day = { date: d, label: `${MONTHS[d.getMonth()]} ${d.getDate()}`, regular: 0, guided: 0, robot: 0 };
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
    else if (b.type === "Self-Guided") day.guided += 1;
    else day.regular += 1;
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
  const [rangeKey, setRangeKey] = useState("7");
  const range = RANGES.find((r) => r.key === rangeKey) || RANGES[0];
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
  const shown = SERIES.filter((x) => tab === "all" || tab === x.key);
  const valueOf = (d) => shown.reduce((sum, x) => sum + d[x.key], 0);
  const totals = days.map(valueOf);
  const total = totals.reduce((a, b) => a + b, 0);
  const ticks = niceTicks(Math.max(...totals, 0));
  const yMax = ticks[ticks.length - 1];

  const plotW = width - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const slot = plotW / days.length;
  const barW = Math.min(30, slot * 0.58);
  const y = (v) => PAD.top + plotH - (v / yMax) * plotH;
  const labelEvery = range.days === 7 ? 1 : 5;

  return (
    <section className={`glass-card bchart ${className}`} style={style}>
      <header className="bchart__head">
        <div>
          <h2 className="bchart__title">Bookings Overview</h2>
          <p className="bchart__sub">{range.upcoming ? `Next ${range.days} days` : `Last ${range.days} days`} · {total} booking{total === 1 ? "" : "s"}</p>
        </div>
        <div className="bchart__range" role="group" aria-label="Date range">
          {RANGES.map((r) => (
            <button key={r.key} type="button" className={`bchart__chip ${rangeKey === r.key ? "is-on" : ""}`} onClick={() => setRangeKey(r.key)}>
              {r.label}
            </button>
          ))}
        </div>
      </header>

      <div className="bchart__legend">
        {shown.map((x) => (
          <span key={x.key}><i className={`bchart__sw bchart__sw--${x.key}`} />{x.label}</span>
        ))}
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
            let base = 0; // height already stacked below the current segment
            const segs = shown.map((x) => {
              const h = (d[x.key] / yMax) * plotH;
              const seg = { key: x.key, count: d[x.key], h, offset: base };
              base += h;
              return seg;
            });
            return (
              <g key={d.label} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                <rect x={PAD.left + slot * i} y={PAD.top} width={slot} height={plotH} fill="transparent" />
                {hover === i && <rect x={PAD.left + slot * i + 2} y={PAD.top} width={slot - 4} height={plotH} className="bchart__hover" rx="8" />}
                {segs.map((g, k) =>
                  g.count > 0 ? (
                    <rect key={g.key} x={cx - barW / 2} y={y(0) - g.offset - g.h} width={barW}
                      height={Math.max(g.h - (k < segs.length - 1 && segs.slice(k + 1).some((n) => n.count > 0) ? 1 : 0), 0)}
                      rx="4" className={`bchart__bar bchart__bar--${g.key}`} />
                  ) : null
                )}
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
            shown.forEach((x) => lines.push(`${x.label}: ${d[x.key]}`));
            const w = 130;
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
        {total === 0 && <p className="bchart__empty">{range.upcoming ? "No upcoming bookings." : "No bookings in this period."}</p>}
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