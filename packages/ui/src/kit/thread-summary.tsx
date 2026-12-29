// What a conversation came to, in a list: what it made, what it read, what it used. After Base's ThreadSummary.
import { useId, type ReactNode } from "react";
import { cx } from "./cx";
import { Icon, type AnyIcon } from "./icons";
import "./thread-summary.css";

/** `media`: its own picture, in place of an icon. `end`: what kind it is, where it is from or how it went, in a word. With neither `href` nor `onSelect` it is only read. */
export interface SummaryItem {
  label: string;
  icon?: AnyIcon;
  media?: ReactNode;
  end?: string;
  href?: string;
  onSelect?: () => void;
}
export type SummarySections = { label: string; items: SummaryItem[] }[];

/** Its sections, one under the other. On its own put it in a `.card`; from a button, in a `Pop`. A section with nothing in it isn't there. */
export function ThreadSummary({ sections, className }: { sections: SummarySections; className?: string }) {
  const id = useId();
  return (
    <div className={cx("summary", className)}>
      {sections.map(
        ({ label, items }, i) =>
          items.length > 0 && (
            <section key={label} aria-labelledby={id + i}>
              <h3 id={id + i} className="menu-label">
                {label}
              </h3>
              <ul>
                {items.map((item, j) => (
                  <li key={j}>
                    <Row {...item} />
                  </li>
                ))}
              </ul>
            </section>
          ),
      )}
    </div>
  );
}

function Row({ label, icon, media, end, href, onSelect }: SummaryItem) {
  const inside = (
    <>
      {icon ? <Icon name={icon} size={16} /> : media}
      <span className="mi-text">{label}</span>
      {end && <span className="mi-end">{end}</span>}
    </>
  );
  if (href)
    return (
      <a className="mi" href={href} target="_blank" rel="noreferrer">
        {inside}
        <span className="sr-only">(opens in a new tab)</span>
      </a>
    );
  return onSelect ? (
    <button type="button" className="mi" onClick={onSelect}>
      {inside}
    </button>
  ) : (
    <div className="mi is-still">{inside}</div>
  );
}
