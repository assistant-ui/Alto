// The shell's menus, as the kit draws them (alto-ui/dropdown-menu): their look here, and how they close. A part of its
// own, which loadMenus loads.
import { createContext, useContext, useEffect, useRef, type ReactNode, type SyntheticEvent } from "react";
import { flushSync } from "react-dom";
import { useLocation } from "react-router";
import {
  DropdownMenu,
  DropdownMenuAnchor,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "alto-ui/dropdown-menu";
import { cn } from "alto-ui/cn";
import { Icon as KitIcon, type AnyIcon } from "alto-ui/kit/icons";
import { formatShortcut } from "@ui-sdk/core";
import { tabAt } from "../shell/tabs/navigation/addresses";
import { Icon, type IconName } from "./icon";
import { choicePill } from "./looks";

/** The kit's glass, corners and type (--kit-*), at least as wide as its button. */
const panel = "z-30 w-max min-w-[min(max(180px,var(--radix-dropdown-menu-trigger-width)),100vw_-_16px)] max-w-[calc(100vw_-_16px)] max-h-[min(var(--radix-dropdown-menu-content-available-height),calc(100dvh_-_16px_-_var(--safe-top)))] p-1.5 rounded-[var(--kit-menu-radius)] bg-(color:--kit-glass) [-webkit-backdrop-filter:var(--kit-menu-blur)] [backdrop-filter:var(--kit-menu-blur)] text-ink text-[length:var(--text-ui)] leading-(--leading-ui) shadow-kit-menu ring-0 outline-none [scrollbar-width:none] motion-reduce:[--tw-animation-duration:0s]";
/** Beside the menu, over it, and as it is; on a phone its rows are in the menu itself, under their row. */
const subPanel = "z-31 min-w-35 max-w-[min(300px,100vw_-_16px)] max-h-[calc(100dvh_-_16px)] overflow-y-auto text-ink ring-0 outline-none not-data-inline:p-1.5 not-data-inline:rounded-[var(--kit-menu-radius)] not-data-inline:bg-(color:--kit-glass) not-data-inline:[-webkit-backdrop-filter:var(--kit-menu-blur)] not-data-inline:[backdrop-filter:var(--kit-menu-blur)] not-data-inline:shadow-kit-menu [scrollbar-width:none] motion-reduce:[--tw-animation-duration:0s] data-inline:border-line";
/** A row: an icon or a picture, each at its own size, its words, and what it does under them. */
const row = "cursor-pointer [&_svg]:block [&_svg:not([class*='size-'])]:size-[revert-layer] [&>svg:last-child:not(:first-child)]:size-3.5! [&>[data-slot$=indicator]_svg]:size-3.5! gap-1.5 min-h-[28.57px] py-0 pl-2 pr-2 rounded-[12px] text-[length:var(--text-ui)] leading-(--leading-ui) focus:bg-hover data-open:bg-hover data-[variant=destructive]:text-danger data-[variant=destructive]:*:[svg]:text-danger data-[variant=destructive]:focus:bg-danger-soft data-[variant=destructive]:focus:text-danger data-disabled:opacity-100 data-disabled:text-ink-subtle has-[.menu-description]:min-h-11.5";
const media = "menu-media inline-flex flex-none text-ink-secondary [&_.icon-tile]:[--icon:20px] [&_.icon-tile]:rounded-xs [&_.avatar]:w-5 [&_.avatar]:h-5 [&_.avatar]:border-none [&_.avatar]:text-[length:10px]";
const label = "pt-1.5 px-2 pb-1 text-[length:var(--text-caption)] leading-(--leading-caption) font-normal text-ink-subtle";

/** Closes the menu, its button having the focus again. */
const Dismiss = createContext<() => void>(() => {});

/** A press or a right-click in a menu stays in it: React passes events up its tree, and what opened the menu (a tab that drags, preloads or opens its own) never hears them. */
const keepIn = (e: SyntheticEvent) => e.stopPropagation();
const keepContextIn = (e: SyntheticEvent) => {
  e.preventDefault();
  e.stopPropagation();
};

/**
 * A menu, for as long as it is rendered. Escape, a press elsewhere (an app's frame too), files dragged in, or
 * another page (Back by a key or a swipe) closes it. A pick closes it first and then acts, all in the pick's own tap:
 * only there does the browser open a tab, Safari from the installed app or an install dialog, and what opens in the
 * page (a dialog) finds the focus on the menu's button, to give it back to.
 */
export function Menu({ label, width, className, children, anchor, x = 0, y = 0, align = "start", side, sideOffset, onClose }: {
  label: string;
  width?: number;
  className?: string;
  children: ReactNode;
  onClose: () => void;
  /** The button it opens from: the menu sits under it, or on `side`, and on the other where there is no room. */
  anchor?: HTMLElement | null;
  /** Without an anchor, a point: a right-click, a long press. */
  x?: number;
  y?: number;
  /** Which edge of the menu meets the anchor's edge, or the point. */
  align?: "start" | "end";
  side?: "top" | "bottom";
  /** How far it is from its button: 4px, or more for a button in a bar. */
  sideOffset?: number;
}) {
  // What had the focus as it opened, for one at a point.
  const before = useRef(document.activeElement);
  const keys = useRef(!!before.current?.matches(":focus-visible"));
  const close = useRef(onClose);
  close.current = onClose;
  const refocus = () => {
    const to = anchor ?? before.current;
    if (to instanceof HTMLElement && to.isConnected) to.focus({ preventScroll: true });
  };
  const dismiss = () => {
    // Gone by the next line, with its hold on the page's focus.
    flushSync(() => close.current());
    refocus();
  };
  // An open file is one page, whatever its address: its own, once the cloud names it, or its app's next step.
  const { pathname } = useLocation();
  const page = tabAt(pathname)?.id ?? pathname;
  const openedOn = useRef(page);
  useEffect(() => {
    if (page !== openedOn.current) close.current();
  }, [page]);
  return (
    <DropdownMenu open onOpenChange={(open) => !open && close.current()}>
      <DropdownMenuAnchor at={anchor ?? { x, y }} />
      <DropdownMenuContent
        aria-label={label}
        aria-labelledby={undefined}
        side={side}
        align={align}
        sideOffset={sideOffset ?? (anchor ? 4 : 0)}
        // In the anchor's <dialog>, which is above everything outside it.
        container={anchor?.closest("dialog")}
        style={{ width }}
        className={cn(panel, className)}
        onPointerDown={keepIn}
        onContextMenu={keepContextIn}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          // Not from what has taken it since.
          if (!document.activeElement || document.activeElement === document.body) refocus();
        }}
      >
        {keys.current && <FirstRow />}
        <Dismiss.Provider value={dismiss}>{children}</Dismiss.Provider>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Opened from the keyboard, the focus starts on the first row, or on the checked one of the choices a picker starts with. */
function FirstRow() {
  const here = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    // After Radix has given the menu itself the focus.
    const soon = requestAnimationFrame(() => {
      const rows = [...(here.current?.closest("[role=menu]")?.querySelectorAll<HTMLElement>("[role^=menuitem]:not([data-disabled])") ?? [])];
      const act = rows.findIndex((r) => r.getAttribute("role") === "menuitem");
      const choices = act < 0 ? rows : rows.slice(0, act);
      (choices.find((r) => r.getAttribute("aria-checked") === "true") ?? rows[0])?.focus();
    });
    return () => cancelAnimationFrame(soon);
  }, []);
  return <span ref={here} hidden />;
}

const oneLine = "overflow-hidden text-ellipsis whitespace-nowrap";
/** `whole`: on as many lines as it takes. */
const Words = ({ children, description, whole }: { children: ReactNode; description?: ReactNode; whole?: boolean }) => (
  <span className={cn("flex flex-col flex-1 min-w-0", whole && "py-1.5 wrap-anywhere")}>
    <span className={whole ? undefined : oneLine}>{children}</span>
    {description != null && <span className={cn("menu-description text-muted-foreground text-caption leading-caption", !whole && oneLine)}>{description}</span>}
  </span>
);

interface RowProps {
  /** The shell's by its name, or one of Hugeicons' or a brand's mark, as the kit takes them. */
  icon?: IconName | Exclude<AnyIcon, string>;
  media?: ReactNode;
  description?: ReactNode;
}
const Mark = ({ icon, media: picture }: RowProps) => (picture != null ? <span className={media}>{picture}</span> : icon && (typeof icon === "string" ? <Icon name={icon} /> : <KitIcon name={icon} size={16} />));
/** What a row has at its end, in quiet ink: a shortcut, a day, or an icon that says where it goes. */
const End = ({ children, className }: { children: ReactNode; className?: string }) => <span className={cn("flex-none text-(color:--kit-ink-3)", className)}>{children}</span>;

/** One disabled with nothing to do is a notice, there to be read: it shows whole. */
export function MenuItem({ children, icon, media, description, whole, end, shortcut, disabled, danger, checked, keepOpen, onClick }: RowProps & {
  children: ReactNode;
  /** Its words on as many lines as they take: what a person must have read before they press it. */
  whole?: boolean;
  end?: ReactNode;
  /** In UI SDK's form ("mod+,"): shown in the platform's keys, not bound. */
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  checked?: boolean;
  /** The menu stays, for another pick: a filter's kinds. */
  keepOpen?: boolean;
  onClick?: () => void;
}) {
  const dismiss = useContext(Dismiss);
  const props = {
    disabled,
    onSelect: (e: Event) => {
      e.preventDefault();
      if (!keepOpen) dismiss();
      onClick?.();
    },
  };
  const inside = (
    <>
      <Mark icon={icon} media={media} />
      <Words description={description} whole={whole || (disabled && !onClick)}>{children}</Words>
      {end != null && end !== false ? <End>{end}</End> : shortcut && <End className="pointer-coarse:hidden">{formatShortcut(shortcut)}</End>}
    </>
  );
  if (checked === undefined)
    return (
      <DropdownMenuItem className={row} variant={danger ? "destructive" : "default"} {...props}>
        {inside}
      </DropdownMenuItem>
    );
  if (keepOpen)
    return (
      <DropdownMenuCheckboxItem className={cn(row, "pr-8")} checked={checked} {...props}>
        {inside}
      </DropdownMenuCheckboxItem>
    );
  return (
    <DropdownMenuRadioGroup value={checked ? "on" : ""} role="none">
      <DropdownMenuRadioItem className={cn(row, "pr-8")} value="on" {...props}>
        {inside}
      </DropdownMenuRadioItem>
    </DropdownMenuRadioGroup>
  );
}

const choicesRow = "menu-choices flex gap-0.5 p-0.5";
const choicesItem = "menu-choice flex-1 h-8 rounded-[calc(var(--radius-lg)_-_4px)] text-ink-subtle focus:bg-hover aria-checked:bg-[color-mix(in_srgb,var(--kit-blue)_14%,transparent)] aria-checked:text-kit-blue";
/** The picked one's fill is drawn once, under the choices, and slides to the first, second or third. */
const pillRow = cn(choicePill, "relative isolate before:absolute before:-z-1 before:pointer-events-none before:inset-y-0.5 before:left-0.5 before:w-7 before:rounded-full before:bg-(color:--choice-fill) before:[box-shadow:var(--choice-edge)] has-[>:nth-child(2)[aria-checked=true]]:before:translate-x-7.5 has-[>:nth-child(3)[aria-checked=true]]:before:translate-x-15 motion-safe:not-has-focus-visible:before:[transition:translate_240ms_var(--kit-ease)]");
const pillItem = "w-7 h-6 rounded-full text-ink-subtle focus:bg-transparent focus:text-ink focus-visible:bg-hover aria-checked:text-ink";

/**
 * A row of choices across a menu's top, each an icon with its name for a tip, as a phone's home screen has a widget's
 * sizes: the one in effect is filled. With `pill`, two or three small ones on one pill, at a row's end. A pick closes the
 * menu, or with `keepOpen` leaves it, so the change shows under it.
 */
export function MenuChoices<T extends string>({ label, value, options, keepOpen, pill, onChange }: { label: string; value: T; options: readonly { value: T; label: string; icon: IconName }[]; keepOpen?: boolean; pill?: boolean; onChange: (value: T) => void }) {
  const dismiss = useContext(Dismiss);
  return (
    <DropdownMenuRadioGroup className={pill ? pillRow : choicesRow} aria-label={label} value={value}>
      {options.map((o) => (
        <DropdownMenuRadioItem
          key={o.value}
          value={o.value}
          className={cn("cursor-pointer grid place-items-center min-h-0 p-0 [&_svg]:block [&_svg:not([class*='size-'])]:size-[revert-layer] [&>[data-slot$=indicator]]:hidden", pill ? pillItem : choicesItem)}
          aria-label={o.label}
          title={o.label}
          onSelect={(e) => {
            e.preventDefault();
            if (!keepOpen) dismiss();
            onChange(o.value);
          }}
        >
          <Icon name={o.icon} size={pill ? 14 : 18} />
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}

/** A row that is words alone, underlined under the pointer or the keys: a notice, or with `href` a link in a tab of its own. */
export function MenuWords({ href, className, onClick, children }: { href?: string; className?: string; onClick?: () => void; children: ReactNode }) {
  const dismiss = useContext(Dismiss);
  return (
    <DropdownMenuItem
      asChild={!!href}
      className={cn("min-h-0 p-0 rounded-none text-inherit text-[length:inherit] leading-[inherit] no-underline cursor-pointer focus:bg-transparent focus:text-inherit focus:underline", className)}
      onSelect={(e) => {
        // A link's own press opens it, after this.
        e.preventDefault();
        dismiss();
        onClick?.();
      }}
    >
      {href ? (
        <a href={href} target="_blank" rel="noopener">
          {children}
        </a>
      ) : (
        children
      )}
    </DropdownMenuItem>
  );
}

/** A row that opens a menu of its own beside the menu it is in, or on a phone under the row. `value`: what is chosen in it now, in quiet words at the row's end. */
export function MenuSub({ label, icon, media, description, value, width, children }: RowProps & { label: string; value?: string; width?: number; children: ReactNode }) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger className={cn(row, "[&>svg:last-child]:text-ink-subtle!")}>
        <Mark icon={icon} media={media} />
        <Words description={description}>{label}</Words>
        {value != null && <span className="flex-none text-muted-foreground">{value}</span>}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className={subPanel} style={{ width }} sideOffset={11} collisionPadding={8} onPointerDown={keepIn} onContextMenu={keepContextIn}>
        {children}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

export const MenuSeparator = () => <DropdownMenuSeparator className="flex-none mx-2 my-1 bg-(color:--kit-line)" />;

/** What is new, newest first, as the kit's MenuNews (alto-ui/kit/account): a ring for each, a line down to the next, and its day at the end. `end`: beside `label`. */
export const MenuNews = ({ label: name, end, items }: { label: string; end?: ReactNode; items: { label: string; end: ReactNode; onClick: () => void }[] }) => (
  <div role="group" aria-label={name}>
    <div className={cn(label, "flex justify-between gap-2")} aria-hidden>
      <span>{name}</span>
      {end}
    </div>
    {items.map((n, i) => (
      <MenuItem
        key={n.label}
        end={n.end}
        media={<span className={cn("relative size-4 before:absolute before:inset-[4.5px] before:border before:border-(color:--kit-ink-3) before:rounded-full", i < items.length - 1 && "after:absolute after:top-[15px] after:left-[7.5px] after:w-px after:h-[11px] after:bg-[color-mix(in_srgb,var(--kit-ink)_10%,transparent)]")} />}
        onClick={n.onClick}
      >
        {n.label}
      </MenuItem>
    ))}
  </div>
);

export const MenuLabel = ({ children }: { children: ReactNode }) => <DropdownMenuLabel className={label}>{children}</DropdownMenuLabel>;
