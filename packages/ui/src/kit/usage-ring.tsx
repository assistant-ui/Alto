import type { ButtonHTMLAttributes, Ref } from "react";
import { cx } from "./cx";
import "./usage-ring.css";

// A module of its own, so Alto's shell has the ring without the rest of the kit: what it shows once pressed is account.tsx's UsageRing.
/** The button of a `UsageRing`: a ring that empties, red for its last tenth. `left`: from 0 to 1; none while it isn't known, which leaves its track alone. */
export function UsageRingButton({ left, className, ref, ...props }: { left?: number; ref?: Ref<HTMLButtonElement> } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" ref={ref} className={cx("ib usage-ring", left !== undefined && left <= 0.1 && "is-low", className)} {...props}>
      <svg width={20} height={20} viewBox="0 0 20 20" fill="none" strokeWidth={1.75} aria-hidden>
        <circle cx={10} cy={10} r={8.5} />
        {!!left && <circle cx={10} cy={10} r={8.5} pathLength={1} strokeDasharray={`${left} 1`} transform="rotate(-90 10 10)" />}
        <rect x={7.5} y={7.5} width={5} height={5} rx={1} transform="rotate(45 10 10)" />
      </svg>
    </button>
  );
}
