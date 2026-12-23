// The shell's one menu: Home's (an app's, Add, Filter), the avatar's and Share's pickers.
// A press or a right-click in a menu stays in it: React passes events up its tree through the portal, and the element
// that opened the menu (a tab that drags, preloads or opens its own menu) never hears them.
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router";
import { tabAt } from "../lib/file-addresses";
import { Icon, type IconName } from "./Icon";

const menuTitle = "menu-title overflow-hidden text-ellipsis whitespace-nowrap";

const menuText = "menu-text flex flex-col flex-1 min-w-0";

/**
 * A menu: the shell's popup panel. Menu places it (fixed, hidden until placed) and it rises from its button. A submenu
 * (MenuSub) is narrower, and over the menu it opened from.
 */
const menuPanel = "menu [--menu-subtle:var(--ink-subtle)] flex flex-col flex-none p-1 rounded-lg bg-popover text-ink shadow-menu fixed left-0 top-0 invisible z-20 w-max min-w-[min(max(180px,var(--anchor-width,0px)),100vw_-_16px)] max-w-[calc(100vw_-_16px)] max-h-[calc(100dvh_-_16px)] overflow-y-auto data-menu-sub:z-31 data-menu-sub:min-w-[min(140px,100vw_-_16px)] data-menu-sub:max-w-[min(300px,100vw_-_16px)] data-placed:visible data-placed:[animation:menu-in_250ms_cubic-bezier(0.22,1,0.36,1)_both] motion-reduce:data-placed:[animation:none]!";
/**
 * One of its rows, a submenu's too: an icon or a picture, its title and what it does under it. A destructive one is the
 * dark red, on the red's wash once it's the one picked.
 */
const menuItem = "menu-item aria-[haspopup=menu]:aria-expanded:bg-hover [&[aria-haspopup='menu']>svg:last-child]:ml-auto flex items-center gap-2 flex-none w-full h-auto min-h-7 py-0 px-2 border-none rounded-[calc(var(--radius-lg)_-_4px)] bg-transparent text-inherit text-ui leading-ui font-normal text-left [transition:background-color_150ms_ease-in-out] [&:has(.menu-description)]:min-h-11.5 [&:is(:hover,_:focus-visible):not(:disabled)]:outline-none [&:is(:hover,_:focus-visible):not(:disabled)]:bg-hover [&>svg]:inline-flex [&>svg]:flex-none [&>svg]:text-muted-foreground [&>svg:first-child]:text-ink-secondary [&.danger]:text-danger [&.danger:is(:hover,_:focus-visible):not(:disabled)]:bg-danger-soft disabled:opacity-100 disabled:text-(color:--menu-subtle) [&:is(.danger,_:disabled)>:is(svg,_.menu-media)]:text-inherit";
const menuMedia = "menu-media inline-flex flex-none text-ink-secondary [&_.icon-tile]:[--icon:20px] [&_.icon-tile]:rounded-xs";
const menuDescription = "menu-description overflow-hidden text-ellipsis whitespace-nowrap text-muted-foreground text-caption leading-caption";

export interface MenuProps {
  label: string;
  width?: number | string;
  className?: string;
  children: ReactNode;
  onClose: () => void;
  /** The button it opens from: the menu sits under it (above when there's no room), at least as wide, and gives focus back to it. */
  anchor?: HTMLElement | null;
  /** Without an anchor, a point: a right-click, a long press. */
  x?: number;
  y?: number;
  /** Which edge of the menu meets the anchor's edge, or the point. */
  align?: "start" | "end";
}

const DismissMenu = createContext<() => void>(() => {});

/** A press in a menu isn't its opener's (the file's header says why). */
const keepIn = (e: SyntheticEvent) => e.stopPropagation();
/** Nor is a right-click, which opens no other menu over it. */
const keepContextIn = (e: SyntheticEvent) => {
  e.preventDefault();
  e.stopPropagation();
};

/**
 * A menu, kept on screen. Arrow keys, Home and End move between its items; Escape, Tab, a press elsewhere, a scroll,
 * a press in an app's frame, or another page (Back by a key or a swipe) closes it. A press on its anchor is the
 * anchor's to handle, so the button can toggle it.
 */
export function Menu({ label, width, children, anchor, x = 0, y = 0, align = "start", className = "", onClose }: MenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const rows = () => [...(ref.current?.querySelectorAll<HTMLElement>("[role^=menuitem]:not(:disabled)") ?? [])];

  // Placed before it shows; in a picker (its first item a choice) the checked item, else the first, takes focus.
  useLayoutEffect(() => {
    const el = ref.current!;
    const t = anchor?.getBoundingClientRect();
    // At least as wide as the button it opens from.
    if (t) el.style.setProperty("--anchor-width", `${t.width}px`);
    const m = el.getBoundingClientRect();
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

  // An open file is one page, whatever its address: its own, once the cloud names it, or its app's next step.
  const { pathname } = useLocation();
  const page = tabAt(pathname)?.id ?? pathname;
  const openedOn = useRef(page);
  useEffect(() => {
    if (page !== openedOn.current) close.current();
  }, [page]);

  useEffect(() => {
    // A submenu (MenuSub) is beside the menu, not in it, and is part of it all the same.
    const mine = (t: Node) => ref.current?.contains(t) || (t instanceof Element && t.closest("[data-menu-sub]") !== null);
    const away = (e: Event) => {
      const t = e.target as Node;
      if (!mine(t) && !anchor?.contains(t)) close.current();
    };
    const moved = (e: Event) => {
      if (!mine(e.target as Node)) close.current();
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
    // A submenu is narrower, and over the menu it opened from.
    <div
      ref={ref}
      className={`${menuPanel} ${className}`.trim()}
      style={{ width }}
      role="menu"
      tabIndex={-1}
      aria-label={label}
      onPointerDown={keepIn}
      onContextMenu={keepContextIn}
      onBlur={(e) => {
        // Reset disables itself while the filter menu stays open.
        if (e.target.matches(":disabled")) (rows()[0] ?? e.currentTarget).focus();
      }}
      onKeyDown={(e) => {
        const list = rows();
        const i = list.indexOf(document.activeElement as HTMLElement);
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
      className={danger ? `${menuItem} danger` : menuItem}
      role={checked === undefined ? "menuitem" : keepOpen ? "menuitemcheckbox" : "menuitemradio"}
      aria-checked={checked}
      disabled={disabled}
      tabIndex={-1}
      onClick={() => {
        if (!keepOpen) dismiss();
        onClick?.();
      }}
    >
      {media != null ? <span className={menuMedia}>{media}</span> : icon && <Icon name={icon} />}
      <span className={menuText}>
        <span className={menuTitle}>{children}</span>
        {description != null && <span className={menuDescription}>{description}</span>}
      </span>
      {checked && <Icon name="tick-02" size={14} />}
    </button>
  );
}

/**
 * A row of choices across a menu's top, each an icon with its name for a tip, as a phone's home screen has a widget's
 * sizes: the one in effect is filled. A pick closes the menu.
 */
export function MenuChoices<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string; icon: IconName }[]; onChange: (value: T) => void }) {
  const dismiss = useContext(DismissMenu);
  return (
    // A menu's row of choices across its top: a widget's sizes. The one in effect is filled.
    <div className="menu-choices flex gap-0.5 p-0.5" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          className="menu-choice flex-1 grid place-items-center h-8 border-none rounded-[calc(var(--radius-lg)_-_4px)] bg-transparent text-(color:--menu-subtle) [transition:background-color_150ms_ease-in-out] [&:is(:hover,_:focus-visible)]:outline-none [&:is(:hover,_:focus-visible)]:bg-hover aria-checked:bg-[color-mix(in_srgb,var(--kit-blue)_14%,transparent)] aria-checked:text-kit-blue"
          role="menuitemradio"
          aria-checked={value === o.value}
          aria-label={o.label}
          title={o.label}
          tabIndex={-1}
          onClick={() => {
            dismiss();
            onChange(o.value);
          }}
        >
          <Icon name={o.icon} size={18} />
        </button>
      ))}
    </div>
  );
}

/**
 * A row that opens a menu of its own beside the menu it is in (on the other side where there's no room, or under
 * the row where neither has any): on a press,
 * a hover, Enter or the right arrow. The left arrow or Escape goes back to the row; a pick in it closes both, unless
 * the item keeps the menu open.
 */
/** `value`: what is chosen in it now, in quiet words at the row's end. */
export function MenuSub({ label, icon, media, description, value, children }: { label: string; value?: string; children: ReactNode } & Pick<MenuItemProps, "icon" | "media" | "description">) {
  const dismiss = useContext(DismissMenu);
  const row = useRef<HTMLButtonElement>(null);
  const sub = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const rows = () => [...(sub.current?.querySelectorAll<HTMLElement>("[role^=menuitem]:not(:disabled)") ?? [])];

  useLayoutEffect(() => {
    const el = sub.current;
    const from = row.current;
    if (!open || !el || !from) return;
    const m = el.getBoundingClientRect();
    const r = from.getBoundingClientRect();
    const parent = from.closest(".menu")!.getBoundingClientRect();
    const right = parent.right + 4;
    const left = parent.left - 4 - m.width;
    const beside = right + m.width <= innerWidth - 8 ? right : left >= 8 ? left : undefined;
    el.style.left = `${beside ?? Math.max(8, parent.right - m.width)}px`;
    // Beside it, its first row is level with the row it opened from.
    el.style.top = `${Math.max(8, Math.min(beside === undefined ? r.bottom + 4 : r.top - 6, innerHeight - m.height - 8))}px`;
    el.dataset.placed = "";
    const enabled = rows();
    (enabled.find((item) => item.getAttribute("aria-checked") === "true") ?? enabled[0] ?? el).focus();
  }, [open]);

  const back = () => {
    setOpen(false);
    row.current?.focus();
  };

  return (
    <>
      <button
        ref={row}
        type="button"
        className="menu-item aria-[haspopup=menu]:aria-expanded:bg-hover [&[aria-haspopup='menu']>svg:last-child]:ml-auto flex items-center gap-2 flex-none w-full h-auto min-h-7 py-0 px-2 border-none rounded-[calc(var(--radius-lg)_-_4px)] bg-transparent text-inherit text-ui leading-ui font-normal text-left [transition:background-color_150ms_ease-in-out] [&:has(.menu-description)]:min-h-11.5 [&:is(:hover,_:focus-visible):not(:disabled)]:outline-none [&:is(:hover,_:focus-visible):not(:disabled)]:bg-hover [&>svg]:inline-flex [&>svg]:flex-none [&>svg]:text-muted-foreground [&>svg:first-child]:text-ink-secondary disabled:opacity-100 disabled:text-(color:--menu-subtle) [&:is(.danger,_:disabled)>:is(svg,_.menu-media)]:text-inherit"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={open}
        tabIndex={-1}
        onClick={() => setOpen(!open)}
        // A move, not an enter: a menu that opens under a still pointer (View, from the account's menu) opens no submenu.
        onPointerMove={(e) => e.pointerType === "mouse" && setOpen(true)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowRight") return;
          e.preventDefault();
          setOpen(true);
        }}
      >
        {media != null ? <span className={menuMedia}>{media}</span> : icon && <Icon name={icon} />}
        <span className={menuText}>
          <span className={menuTitle}>{label}</span>
          {description != null && <span className={menuDescription}>{description}</span>}
        </span>
        {value != null && <span className="flex-none text-muted-foreground">{value}</span>}
        <Icon name="arrow-right-01" size={14} />
      </button>
      {open &&
        createPortal(
          <div
            ref={sub}
            className={menuPanel}
            data-menu-sub=""
            role="menu"
            tabIndex={-1}
            aria-label={label}
            onPointerDown={keepIn}
            onContextMenu={keepContextIn}
            onBlur={(e) => {
              // Focus went back to the menu's other rows, or away: this one is done.
              const to = e.relatedTarget as Node | null;
              if (to && !e.currentTarget.contains(to) && to !== row.current) setOpen(false);
            }}
            onKeyDown={(e) => {
              // The menu it is beside doesn't act on these too.
              e.stopPropagation();
              const list = rows();
              const i = list.indexOf(document.activeElement as HTMLElement);
              const go = (n: number) => (e.preventDefault(), list[(n + list.length) % list.length]?.focus());
              if (e.key === "ArrowDown") go(i + 1);
              else if (e.key === "ArrowUp") go(i - 1);
              else if (e.key === "Home") go(0);
              else if (e.key === "End") go(list.length - 1);
              else if (e.key === "ArrowLeft" || e.key === "Escape") (e.preventDefault(), back());
              else if (e.key === "Tab") (e.preventDefault(), dismiss());
            }}
          >
            {children}
          </div>,
          row.current?.closest("dialog") ?? document.body,
        )}
    </>
  );
}

export function MenuSeparator() {
  return <div className="menu-separator flex-none h-px my-1.5 mx-2 bg-line" role="separator" />;
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="menu-label flex-none pt-1.5 px-2 pb-1 text-ui leading-ui text-(color:--menu-subtle)">{children}</div>;
}
