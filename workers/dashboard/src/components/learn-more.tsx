import type { ReactNode } from "react";
import { Link } from "react-router";

/** The kit's LearnMore (alto-ui/kit): a link onward whose chevron grows a stem into an arrow on hover, a line drawn under its words. */
export function LearnMore({ to, children }: { to: string; children: ReactNode }) {
  return (
    // LearnMore, the kit's: on hover its chevron grows a stem into an arrow and steps right, and a line draws under
    // its words.
    <Link to={to} className="learn inline-flex items-center gap-1 rounded-[4px] text-ui leading-ui font-normal text-ink no-underline outline-none">
      <span className="learn-text [background:linear-gradient(currentColor,currentColor)_0_100%_/_0_1px_no-repeat] [transition:background-size_250ms_cubic-bezier(0.22,1,0.36,1)] [.learn:is(:hover,_:focus-visible)_&]:[background-size:100%_1px]">{children}</span>
      <svg className="learn-arrow flex-none overflow-visible stroke-current [stroke-width:1.2] [stroke-linecap:round] [stroke-linejoin:round]" width={16} height={14} viewBox="0 0 16 14" fill="none" aria-hidden>
        <path className="learn-stem [stroke-dasharray:1] [stroke-dashoffset:1] opacity-0 [transition:stroke-dashoffset_250ms_cubic-bezier(0.22,1,0.36,1),opacity_80ms_ease-in-out] [.learn:is(:hover,_:focus-visible)_&]:[stroke-dashoffset:0] [.learn:is(:hover,_:focus-visible)_&]:opacity-100" d="M13 7H3.5" pathLength={1} />
        <path className="learn-head [transition:transform_250ms_cubic-bezier(0.22,1,0.36,1)] [.learn:is(:hover,_:focus-visible)_&]:[transform:translateX(3.5px)]" d="M5.5 3 9.5 7l-4 4" />
      </svg>
    </Link>
  );
}
