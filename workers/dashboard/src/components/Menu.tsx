// The shell's one menu: Home's (an app's, Add, Filter), the header's (New, the avatar's) and Share's pickers.
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "./Icon";

export interface MenuItem {
  label: ReactNode;
  /** Before the label, in a menu of things to do to something (an app's). Every item of such a menu has one. */
  icon?: IconName;
  /** Its key, where the label isn't text. */
  key?: string;
  run: () => void;
  danger?: boolean;
  /** A rule above this item. */
  separator?: boolean;
  /** A choice: a tick shows on a checked one. */
  checked?: boolean;
  /** The menu stays open when it's picked: one of several choices that can be on together. */
  keepOpen?: boolean;
  disabled?: boolean;
}

/** Something in a menu that isn't an item: a note, a list. */
export interface MenuNode {
  key: string;
  node: ReactNode;
}

export interface MenuProps {
  label: string;
  items: (MenuItem | MenuNode)[];
  /** The button it opens from: the menu sits under it (above when there's no room), and gives focus back to it. */
  anchor?: HTMLElement | null;
  /** Without an anchor, a point: a right-click, a long press. */
  x?: number;
  y?: number;
  /** Which edge of the menu meets the anchor's edge, or the point. */
  align?: "start" | "end";
  className?: string;
  onClose: () => void;
}

/**
 * A menu, kept on screen. Arrow keys, Home and End move between its items; Escape, Tab, a press elsewhere, a scroll
 * or a press in an app's frame closes it. A press on its anchor is the anchor's to handle, so the button can toggle it.
 */
export function Menu({ label, items, anchor, x = 0, y = 0, align = "start", className = "", onClose }: MenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const rows = () => [...(ref.current?.querySelectorAll<HTMLButtonElement>("button[role^=menuitem]:not(:disabled)") ?? [])];

  // Placed before it shows; the checked item, or the first, takes focus.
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
    (el.querySelector<HTMLButtonElement>('[aria-checked="true"]') ?? rows()[0])?.focus();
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

  // In <body>, so no transformed ancestor makes position: fixed relative to it; or in the anchor's <dialog>, which is
  // above everything outside it.
  return createPortal(
    <div
      ref={ref}
      className={`menu ${className}`.trim()}
      role="menu"
      aria-label={label}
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
      {items.map((it) =>
        "node" in it ? (
          <div key={it.key} role="none">
            {it.node}
          </div>
        ) : (
          <div key={it.key ?? String(it.label)} role="none">
            {it.separator && <hr />}
            <button
              type="button"
              role={it.checked === undefined ? "menuitem" : it.keepOpen ? "menuitemcheckbox" : "menuitemradio"}
              aria-checked={it.checked}
              className={it.danger ? "danger" : undefined}
              disabled={it.disabled}
              tabIndex={-1}
              onClick={() => {
                if (!it.keepOpen) done();
                it.run();
              }}
            >
              {it.icon && <Icon name={it.icon} />}
              <span className="menu-label">{it.label}</span>
              {it.checked && <Icon name="tick-02" />}
            </button>
          </div>
        ),
      )}
    </div>,
    anchor?.closest("dialog") ?? document.body,
  );
}
