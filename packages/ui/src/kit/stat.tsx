import { NumberPop } from "./number-pop";
import "./stat.css";

/** One figure that matters, under its name. `change`: how much it moved, "18%"; `up`: which way, and `good`: whether that is what was wanted. */
export const Stat = ({ label, value, change, up = true, good = up }: { label: string; value: string; change?: string; up?: boolean; good?: boolean }) => (
  <div className="stat">
    <span>{label}</span>
    <p>
      <NumberPop value={value} />
      {change && (
        <small className={good ? "is-good" : "is-bad"}>
          <span aria-hidden>{up ? "↑" : "↓"}</span>
          <span className="sr-only">{up ? "up" : "down"} </span>
          {change}
        </small>
      )}
    </p>
  </div>
);
