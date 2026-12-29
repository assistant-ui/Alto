import { Search01Icon } from "@hugeicons/core-free-icons";
import { useEffect, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { cx } from "./cx";
import { Glass } from "./glass";
import { Icon, type AnyIcon } from "./icons";
import { Tip } from "./overlays/tip";
import "./tab-bar.css";

/**
 * An app's three to five places, on glass that floats over the foot of a phone. Beside a page, use a `Sidebar`. `onSearch`: search
 * is there too, on glass of its own. `over`: what scrolls under it; scrolled down, only the place you are in is left, and a press or
 * scrolling up brings the rest back. `accessory`: what goes on whichever place is open, such as a player: over the bar, and beside it while it is small.
 `plain`: it is on a plain page,
 * where glass has nothing to show, so it is only its icons.
 */
export function TabBar<T extends string>({ label, value, tabs, plain, onChange, onSearch, accessory, over }: { label: string; plain?: boolean; value: T; tabs: { value: T; label: string; icon: AnyIcon }[]; onChange: (value: T) => void; onSearch?: () => void; accessory?: ReactNode; over?: RefObject<HTMLElement | null> }) {
  const [small, setSmall] = useState(false);
  useEffect(() => {
    const page = over?.current;
    if (!page) return;
    let from = page.scrollTop;
    const scroll = () => {
      const to = page.scrollTop;
      if (to < 8) setSmall(false);
      else if (Math.abs(to - from) < 12) return;
      else setSmall(to > from);
      from = to;
    };
    page.addEventListener("scroll", scroll, { passive: true });
    return () => page.removeEventListener("scroll", scroll);
  }, [over]);
  const at = tabs.findIndex((tab) => tab.value === value);
  if (plain)
    return (
      <nav className="tab-row" aria-label={label} style={{ "--at": at, "--of": tabs.length } as CSSProperties}>
        {at >= 0 && <span aria-hidden />}
        {tabs.map((tab, i) => (
          <Tip key={tab.value} label={tab.label} side="top">
            <button type="button" aria-label={tab.label} aria-current={tab.value === value ? "page" : undefined} style={{ gridColumn: i + 1 }} onClick={() => onChange(tab.value)}>
              <Icon name={tab.icon} size={20} />
            </button>
          </Tip>
        ))}
      </nav>
    );
  return (
    <div className={cx("tab-bar", small && "is-small", !!accessory && "has-accessory")}>
      {accessory && <Glass className="tab-bar-accessory">{accessory}</Glass>}
      <Glass className="tab-bar-tabs" style={{ "--at": at, "--of": tabs.length } as CSSProperties}>
        <nav aria-label={label}>
          {at >= 0 && <span className="tab-bar-thumb" aria-hidden />}
          {tabs.map((tab) => {
            const on = tab.value === value;
            return (
              <button key={tab.value} type="button" aria-current={on ? "page" : undefined} inert={small && !on} onClick={() => (small ? setSmall(false) : onChange(tab.value))}>
                <Icon name={tab.icon} size={22} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>
      </Glass>
      {onSearch && (
        <Glass live className="tab-bar-search">
          <button type="button" aria-label="Search" onClick={onSearch}>
            <Icon name={Search01Icon} size={22} />
          </button>
        </Glass>
      )}
    </div>
  );
}
