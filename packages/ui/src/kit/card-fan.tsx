import { Children, type CSSProperties, type ReactNode } from "react";
import { cx } from "./cx";
import "./card-fan.css";

/** Three to five small cards in a pile that fans out under the pointer, or when it is pressed on a phone. `label`: what they are. `open`: it stays open, the sides a little out of focus, and `width` is a card's. */
export function CardFan({ label, open, width, children }: { label: string; open?: boolean; width?: string; children: ReactNode }) {
  const cards = Children.toArray(children);
  const middle = (cards.length - 1) / 2;
  return (
    <div className={cx("card-fan", open && "is-open")} style={{ width }} role="group" aria-label={label} tabIndex={0}>
      {cards.map((card, i) => (
        <div key={i} style={{ "--from": i - middle, "--far": Math.abs(i - middle), zIndex: cards.length - Math.round(Math.abs(i - middle)) } as CSSProperties}>
          {card}
        </div>
      ))}
    </div>
  );
}
