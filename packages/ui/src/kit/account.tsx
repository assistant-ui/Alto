// What a sidebar's foot opens: who you are, what is new, and how much is left of a plan.
import { Children, Fragment, type ReactNode } from "react";
import { Avatar } from "./avatar";
import { Item, Line, Pop } from "./overlays/menu";
import { UsageMeter } from "./usage-meter";
import { UsageRingButton } from "./usage-ring";
import "./account.css";

/** Who a menu is about, as its first thing. A `Line` goes under it. */
export const MenuWho = ({ name, detail, image }: { name: string; detail?: string; image?: string }) => (
  <div className="menu-who">
    <Avatar name={name} image={image} size={24} />
    <span>
      <span translate="no">{name}</span>
      {detail && <small>{detail}</small>}
    </span>
  </div>
);

/** What is new, newest first, as rows of a menu with a line from each to the next. `end`: its day. */
export const MenuNews = ({ label, items }: { label: string; items: { label: string; end?: ReactNode; onSelect: () => void }[] }) => (
  <div role="group" aria-label={label}>
    <div className="menu-label" aria-hidden>
      {label}
    </div>
    {items.map(({ label, end, onSelect }) => (
      <Item key={label} media={<span className="mi-step" />} end={end} onSelect={onSelect}>
        {label}
      </Item>
    ))}
  </div>
);

/** How much is left of a plan, as a ring that empties, red for its last tenth. `left`: from 0 to 1. Pressed, it shows `about`, `rows` of what there is and how much (a bar for one with `left`), and `children`: buttons of class `mi`, to do something about it. */
export function UsageRing({ label = "Usage", left, about, rows, side = "top", align = "end", children }: { label?: string; left: number; about?: ReactNode; rows: { label: string; value?: ReactNode; left?: number }[]; side?: "top" | "bottom"; align?: "start" | "center" | "end"; children?: ReactNode }) {
  const share = Math.min(Math.max(left, 0), 1);
  const said = `${label}, ${Math.round(share * 100)}% left`;
  return (
    <Pop label={label} tip={said} side={side} align={align} className="usage" trigger={<UsageRingButton left={share} aria-label={said} />}>
      {about && (
        <>
          <p className="menu-label">{about}</p>
          <Line />
        </>
      )}
      {rows.map(({ label, left }) => left !== undefined && <UsageMeter key={label} label={label} value={1 - left} max={1} reading="left" />)}
      <dl>
        {rows.map(
          ({ label, value, left }) =>
            left === undefined && (
              <Fragment key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </Fragment>
            ),
        )}
      </dl>
      {Children.count(children) > 0 && (
        <>
          <Line />
          {children}
        </>
      )}
    </Pop>
  );
}
