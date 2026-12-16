// The shell's one menu: Home's (an app's, Add, Filter), the avatar's and Share's pickers.
import { createContext, useContext, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "./Icon";

export interface MenuProps {
  label: string;
  width?: number | string;
  className?: string;
  children: ReactNode;
  onClose: () => void;
  /** The button it opens from: the menu sits under it (above when there's no room), and gives focus back to it. */
  anchor?: HTMLElement | null;
  /** Without an anchor, a point: a right-click, a long press. */
  x?: number;
  y?: number;
  /** Which edge of the menu meets the anchor's edge, or the point. */
  align?: "start" | "end";
}

const DismissMenu = createContext<() => void>(() => {});

/**
 * A menu, kept on screen. Arrow keys, Home and End move between its items; Escape, Tab, a press elsewhere, a scroll
 * or a press in an app's frame closes it. A press on its anchor is the anchor's to handle, so the button can toggle it.
 */
export function Menu({ label, width, children, anchor, x = 0, y = 0, align = "start", className = "", onClose }: MenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const rows = () => [...(ref.current?.querySelectorAll<HTMLButtonElement>("button[role^=menuitem]:not(:disabled)") ?? [])];

  // Placed before it shows; in a picker (its first item a choice) the checked item, else the first, takes focus.
  useLayoutEffect(() => {
    const el = ref.current!;
    const m = el.getBoundingClientRect();
    const t = anchor?.getBoundingClientRect();
    const edge = t ? (align === "end" ? t.right : t.left) : x;
    const below = t ? t.bottom + 4 : y;
    const top = t && below + m.height > innerHeight - 8 && t.top - 4 - m.height >= 8 ? t.top - 4 - m.height : below;
    el.style.left = `${Math.max(8, Math.min(align === "end" ? edge - m.width : edge, innerWidth - m.width - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(top, innerHeight - m.height - 8))}px`;
    el.dataset.placed = "";
    const enabled = rows();
    const picker = enabled[0]?.getAttribute("role") !== "menuitem";
    ((picker && enabled.find((row) => row.getAttribute("aria-checked") === "true")) || enabled[0] || el).focus();
  }, [anchor, x, y, align]);

  useEffect(() => {
    const away = (e: Event) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !anchor?.contains(t)) close.current();
    };
    const moved = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) close.current();
    };
    // A press in a frame never reaches this document: the window loses focus to the frame instead. Losing focus any
    // other way (another window, the browser's own UI, a host that embeds the shell) leaves the menu open.
    const blurred = () => setTimeout(() => document.activeElement?.tagName === "IFRAME" && close.current());
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("scroll", moved, true);
    window.addEventListener("blur", blurred);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("scroll", moved, true);
      window.removeEventListener("blur", blurred);
    };
  }, [anchor]);

  const done = () => {
    onClose();
    anchor?.focus();
  };

  const menu = (
    <div
      ref={ref}
      className={`menu ${className}`.trim()}
      style={{ width }}
      role="menu"
      tabIndex={-1}
      aria-label={label}
      onBlur={(e) => {
        // Reset disables itself while the filter menu stays open.
        if (e.target.matches(":disabled")) (rows()[0] ?? e.currentTarget).focus();
      }}
      onKeyDown={(e) => {
        const list = rows();
        const i = list.indexOf(document.activeElement as HTMLButtonElement);
        const go = (n: number) => (e.preventDefault(), list[(n + list.length) % list.length]?.focus());
        if (e.key === "ArrowDown") go(i + 1);
        else if (e.key === "ArrowUp") go(i - 1);
        else if (e.key === "Home") go(0);
        else if (e.key === "End") go(list.length - 1);
        else if (e.key === "Escape" || e.key === "Tab") {
          e.preventDefault();
          e.stopPropagation();
          done();
        }
      }}
    >
      <DismissMenu.Provider value={done}>{children}</DismissMenu.Provider>
    </div>
  );
  // In <body>, so no transformed ancestor makes position: fixed relative to it; or in the anchor's <dialog>, which is
  // above everything outside it.
  return createPortal(menu, anchor?.closest("dialog") ?? document.body);
}

export interface MenuItemProps {
  children: ReactNode;
  icon?: IconName;
  media?: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  danger?: boolean;
  checked?: boolean;
  /** Filters stay open for multiple choices. Share's radio choices close on selection. */
  keepOpen?: boolean;
  onClick?: () => void;
}

export function MenuItem({
  children, icon, media, description, disabled, danger, checked, keepOpen, onClick,
}: MenuItemProps) {
  const dismiss = useContext(DismissMenu);
  return (
    <button
      type="button"
      className={danger ? "menu-item danger" : "menu-item"}
      role={checked === undefined ? "menuitem" : keepOpen ? "menuitemcheckbox" : "menuitemradio"}
      aria-checked={checked}
      disabled={disabled}
      tabIndex={-1}
      onClick={() => {
        if (!keepOpen) dismiss();
        onClick?.();
      }}
    >
      {media != null ? <span className="menu-media">{media}</span> : icon && <Icon name={icon} />}
      <span className="menu-text">
        <span className="menu-title">{children}</span>
        {description != null && <span className="menu-description">{description}</span>}
      </span>
      {checked && <Icon name="tick-02" size={14} />}
    </button>
  );
}

export function MenuSeparator() {
  return <div className="menu-separator" role="separator" />;
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="menu-label">{children}</div>;
}
