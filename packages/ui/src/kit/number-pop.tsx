import type { CSSProperties } from "react";
import { useChange } from "./change";
import { cx } from "./cx";

/** A number whose changed digits pop in: from under it as it grows, from over it as it shrinks. */
export function NumberPop({ value }: { value: number | string }) {
  const { now, was = now, n } = useChange(String(value));
  const number = (text: string) => parseFloat(text.replace(/[^0-9.-]/g, ""));
  const chars = [...now];
  const before = [...was];
  let order = 0;
  return (
    <span className="number-pop" data-down={number(now) < number(was) || undefined}>
      <span className="sr-only">{now}</span>
      {chars.map((char, i) => {
        const fromEnd = chars.length - 1 - i;
        const changed = n > 0 && before[before.length - 1 - fromEnd] !== char;
        return (
          <span key={`${fromEnd}:${char}${changed ? `:${n}` : ""}`} aria-hidden className={cx("number-pop-char", changed && "is-new")} style={changed ? ({ "--i": order++ } as CSSProperties) : undefined}>
            {char}
          </span>
        );
      })}
    </span>
  );
}
