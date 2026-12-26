// The shell's menus, as the kit draws them (alto-ui/dropdown-menu): their look here, and how they close. A part of its
// own, which Menu.tsx loads.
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
import { tabAt } from "../lib/file-addresses";
import { Icon, type IconName } from "./Icon";

/** The kit's glass, corners and type (--kit-*), at least as wide as its button. */
const panel = "z-30 w-max min-w-[min(max(180px,var(--radix-dropdown-menu-trigger-width)),100vw_-_16px)] max-w-[calc(100vw_-_16px)] max-h-[min(var(--radix-dropdown-menu-content-available-height),calc(100dvh_-_16px_-_var(--safe-top)))] p-1.5 rounded-[var(--kit-menu-radius)] bg-(color:--kit-glass) [-webkit-backdrop-filter:var(--kit-menu-blur)] [backdrop-filter:var(--kit-menu-blur)] text-ink text-[length:var(--text-ui)] leading-(--leading-ui) shadow-kit-menu ring-0 outline-none [scrollbar-width:none] motion-reduce:[--tw-animation-duration:0s]";
/** Beside the menu, over it; on a phone its rows are in the menu itself, under their row. */
const subPanel = "z-31 min-w-35 max-w-[min(300px,100vw_-_16px)] max-h-[calc(100dvh_-_16px)] overflow-y-auto rounded-lg text-ink ring-0 outline-none not-data-inline:shadow-menu motion-reduce:[--tw-animation-duration:0s] data-inline:border-line";
/** A row: an icon or a picture, each at its own size, its words, and what it does under them. */
const row = "[&_svg]:block [&_svg:not([class*='size-'])]:size-[revert-layer] [&>svg:last-child:not(:first-child)]:size-3.5! [&>[data-slot$=indicator]_svg]:size-3.5! gap-1.5 min-h-[28.57px] py-0 pl-2 pr-2 rounded-[12px] text-[length:var(--text-ui)] leading-(--leading-ui) focus:bg-hover data-open:bg-hover data-[variant=destructive]:text-danger data-[variant=destructive]:focus:bg-danger-soft data-[variant=destructive]:focus:text-danger data-disabled:opacity-100 data-disabled:text-ink-subtle has-[.menu-description]:min-h-11.5";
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
  icon?: IconName;
  media?: ReactNode;
  description?: ReactNode;
}
const Mark = ({ icon, media: picture }: RowProps) => (picture != null ? <span className={media}>{picture}</span> : icon && <Icon name={icon} />);

/** One disabled with nothing to do is a notice, there to be read: it shows whole. */
export function MenuItem({ children, icon, media, description, disabled, danger, checked, keepOpen, onClick }: RowProps & {
  children: ReactNode;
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
      <Words description={description} whole={disabled && !onClick}>{children}</Words>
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

/**
 * A row of choices across a menu's top, each an icon with its name for a tip, as a phone's home screen has a widget's
 * sizes: the one in effect is filled. A pick closes the menu, or with `keepOpen` leaves it, so the change shows under it.
 */
export function MenuChoices<T extends string>({ label, value, options, keepOpen, className = "menu-choices flex gap-0.5 p-0.5", choice = "menu-choice flex-1 h-8 rounded-[calc(var(--radius-lg)_-_4px)] text-ink-subtle focus:bg-hover aria-checked:bg-[color-mix(in_srgb,var(--kit-blue)_14%,transparent)] aria-checked:text-kit-blue", size = 18, onChange }: { label: string; value: T; options: readonly { value: T; label: string; icon: IconName }[]; keepOpen?: boolean; className?: string; choice?: string; size?: number; onChange: (value: T) => void }) {
  const dismiss = useContext(Dismiss);
  return (
    <DropdownMenuRadioGroup className={className} aria-label={label} value={value}>
      {options.map((o) => (
        <DropdownMenuRadioItem
          key={o.value}
          value={o.value}
          className={cn("grid place-items-center min-h-0 p-0 [&_svg]:block [&_svg:not([class*='size-'])]:size-[revert-layer] [&>[data-slot$=indicator]]:hidden", choice)}
          aria-label={o.label}
          title={o.label}
          onSelect={(e) => {
            e.preventDefault();
            if (!keepOpen) dismiss();
            onChange(o.value);
          }}
        >
          <Icon name={o.icon} size={size} />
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
export function MenuSub({ label, icon, media, description, value, children }: RowProps & { label: string; value?: string; children: ReactNode }) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger className={row}>
        <Mark icon={icon} media={media} />
        <Words description={description}>{label}</Words>
        {value != null && <span className="flex-none text-muted-foreground">{value}</span>}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className={subPanel} onPointerDown={keepIn} onContextMenu={keepContextIn}>
        {children}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

export const MenuSeparator = () => <DropdownMenuSeparator className="flex-none mx-2 my-1 bg-line" />;

export const MenuLabel = ({ children }: { children: ReactNode }) => <DropdownMenuLabel className={label}>{children}</DropdownMenuLabel>;
