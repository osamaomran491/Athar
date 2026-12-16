import { Fragment } from "react";
import { motion } from "framer-motion";
import { LuArrowUpRight, LuArrowDownRight } from "react-icons/lu";

export default function StatCard({ label, value, change, byCurrency, className = "" }) {
  // a change that starts with "-" is shown as a drop (red arrow down)
  const isDrop = typeof change === "string" && change.trim().startsWith("-");
  const TrendIcon = isDrop ? LuArrowDownRight : LuArrowUpRight;

  // revenue with more than one currency → one block per currency (EGP first)
  const parts =
    byCurrency && typeof byCurrency === "object"
      ? Object.entries(byCurrency)
          .sort(([a], [b]) => (a === "EGP" ? -1 : b === "EGP" ? 1 : a.localeCompare(b)))
          .map(([currency, amount]) => ({
            currency,
            amount: Math.round(Number(amount) || 0).toLocaleString(),
          }))
      : [];

  return (
    <motion.article className={`glass-card stat-card ${className}`}>
      <h2 className="stat-card__label">{label}</h2>

      {parts.length > 1 ? (
        <div className="stat-card__multi">
          {parts.map((p, i) => (
            <Fragment key={p.currency}>
              {i > 0 && (
                <span className="stat-card__amp" aria-hidden="true">
                  &amp;
                </span>
              )}
              <div className="stat-card__part">
                <span className="stat-card__amount">{p.amount}</span>
                <span className="stat-card__cur">{p.currency}</span>
              </div>
            </Fragment>
          ))}
        </div>
      ) : (
        // the number and the weekly change only show when there is real data
        value && <p className="stat-card__value">{value}</p>
      )}

      {change && (
        <p className={`stat-card__trend ${isDrop ? "stat-card__trend--down" : ""}`}>
          <TrendIcon className="stat-card__arrow" />
          <span className="stat-card__change">{change}</span>
          <span className="stat-card__note">From last week</span>
        </p>
      )}
    </motion.article>
  );
}