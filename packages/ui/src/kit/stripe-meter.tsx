import { Icon, type AnyIcon } from "./icons";
import type { CSSProperties } from "react";
import "./stripe-meter.css";

/** How much of something, in stripes: `value` of `max`, a stripe each, in its brand's `color` or in ink. */
export const StripeMeter = ({ label, value, max = 10, color }: { label: string; value: number; max?: number; color?: string }) => (
  <span className="stripes" role="meter" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={max} style={color ? ({ "--color": color } as CSSProperties) : undefined}>
    {Array.from({ length: max }, (_, i) => (
      <i key={i} className={i < value ? "is-on" : undefined} style={{ "--i": i } as CSSProperties} />
    ))}
  </span>
);

/** Things of a kind beside each other, by how much each has: a logo, a name and a `StripeMeter`. */
export const StripeList = ({ title, max, items }: { title: string; max?: number; items: { name: string; icon: AnyIcon; value: number; color?: string }[] }) => (
  <section className="stripe-list" aria-label={title}>
    <h3>{title}</h3>
    <ul>
      {items.map(({ name, icon, value, color }) => (
        <li key={name}>
          <Icon name={icon} size={18} />
          <span>{name}</span>
          <StripeMeter label={name} value={value} max={max} color={color} />
        </li>
      ))}
    </ul>
  </section>
);
