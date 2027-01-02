import { popover } from "@ui-sdk/core/popover";
import { Menu as MenuRoot, MenuCheckboxItem, MenuContent, MenuItem, MenuSub, MenuSubContent, MenuSubTrigger, MenuTrigger } from "@ui-sdk/react/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { useId, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { Icon, type AnyIcon } from "./icons";
import { cx } from "./cx";
import { keep } from "./keep";
import { useNarrow } from "./panel";
import { useMac, keys, Reached, type Side, Tip } from "./tip";

/**
 * Where the focus goes when a popup closes: back to what had it, so a text being written keeps its caret. With
 * nothing having it, that is the page's `data-refocus`, such as a canvas the arrow keys move on.
 */
export function useBack() {
  const had = useRef<HTMLElement | null>(null);
  return {
    onOpenChange: (open: boolean) => {
      if (!open) return;
      const now = document.activeElement as HTMLElement;
      // A `data-cell` that is written ends as it loses the focus: what it is in has it selected then.
      had.current = now === document.body || now.closest("[data-cell]") ? document.querySelector<HTMLElement>("[data-refocus]") : now;
    },
    refocus: () => had.current,
  };
}

type MenuProps = {
  trigger: ReactElement;
  disabled?: boolean;
  tip?: string;
  side?: Side;
  align?: "start" | "center" | "end";
  offset?: number;
  shift?: number;
  width?: number | "trigger";
  label?: string;
  className?: string;
  refocus?: () => HTMLElement | null;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
};

/** What the button of a closed one says. */
const closed = (popup: "menu" | "dialog", disabled?: boolean) => ({ type: "button", "aria-haspopup": popup, "aria-expanded": false, "aria-disabled": disabled || undefined, "data-disabled": disabled ? "" : undefined });

/**
 * A menu and the control that opens it. `trigger` is an element that passes its props to a button; give it a tooltip with
 * `tip`. `width`: in px, or "trigger" for as wide as that is, as an account's at a sidebar's foot is. `refocus`: where the focus goes once it closes, when that isn't where it was (useBack).
 */
export function Menu(props: MenuProps) {
  // With a `tip` it is there at once, as that may have to name the button.
  if (props.tip) return <MenuMade {...props} />;
  return (
    <Reached button={props.trigger} says={closed("menu", props.disabled)}>
      {(trigger) => <MenuMade {...props} trigger={trigger} />}
    </Reached>
  );
}

function MenuMade({ trigger, disabled, tip, side = "bottom", align = "start", offset = 7, shift = 0, width, label, className, refocus, onOpenChange, children }: MenuProps) {
  const back = useBack();
  const to = refocus ?? back.refocus;
  const button = <MenuTrigger render={trigger} disabled={disabled} focusableWhenDisabled onMouseDown={keep} />;
  return (
    <MenuRoot
      onOpenChange={(open, { reason }) => {
        back.onOpenChange(open);
        // A press beside a menu does nothing but close it, and the SDK leaves the focus nowhere then.
        if (reason === "outside-press") to()?.focus({ preventScroll: true });
        onOpenChange?.(open);
      }}
    >
      {tip ? <Tip label={tip}>{button}</Tip> : button}
      <MenuContent className={cx("menu", className)} side={side} align={align} sideOffset={offset} alignOffset={shift} aria-label={label ?? tip} style={width ? { width: width === "trigger" ? "var(--anchor-width)" : width } : undefined} finalFocus={to}>
        {children}
      </MenuContent>
    </MenuRoot>
  );
}

/** A row of a menu. `checked`: it is one that can be on, and whether it is. `soon`: it is in the design but nothing is behind it yet, and says so. */
export function Item({ icon, media, end, shortcut, checked, danger, soon, disabled, keepOpen, style, onSelect, children }: {
  icon?: AnyIcon;
  media?: ReactNode;
  end?: ReactNode;
  shortcut?: string;
  checked?: boolean;
  danger?: boolean;
  soon?: boolean;
  disabled?: boolean;
  keepOpen?: boolean;
  style?: CSSProperties;
  onSelect?: () => void;
  children: ReactNode;
}) {
  const id = useId();
  const mac = useMac();
  const props = { className: cx("mi", danger && "is-danger"), disabled: disabled || soon, closeOnSelect: !keepOpen, style };
  const row = (
    <>
      {media ?? (icon && <Icon name={icon} size={16} />)}
      <span className="mi-text">{children}</span>
      {soon ? <span className="mi-end">Soon</span> : end !== undefined ? <span className="mi-end">{end}</span> : shortcut ? <span className="mi-end">{keys(shortcut, mac)}</span> : null}
      {checked && (
        <span className="mi-check">
          <Icon name="check" size={16} />
        </span>
      )}
    </>
  );
  if (checked === undefined) return <MenuItem {...props} onSelect={() => onSelect?.()}>{row}</MenuItem>;
  return (
    <MenuCheckboxItem {...props} value={id} checked={checked} onCheckedChange={() => onSelect?.()}>
      {row}
    </MenuCheckboxItem>
  );
}

/** A row that opens another menu beside it. `end`: what is picked in it now. `up`: it is over something with an end, so it opens to the start and upward. A phone has no room beside a menu: there it opens under its row, or over it with `up`. */
export function Sub({ icon, label, end, up, width, className, children }: { icon?: AnyIcon; label: string; end?: ReactNode; up?: boolean; width?: number; className?: string; children: ReactNode }) {
  const narrow = useNarrow();
  return (
    <MenuSub>
      <MenuSubTrigger className="mi">
        {icon && <Icon name={icon} size={16} />}
        <span className="mi-text">{label}</span>
        {end !== undefined && <span className="mi-end">{end}</span>}
        <span className="mi-end">
          <Icon name="chevron-right" size={16} />
        </span>
      </MenuSubTrigger>
      <MenuSubContent className={cx("menu", className)} sideOffset={narrow ? 4 : 11} {...(up ? { side: narrow ? "top" : "left", align: "end" } : narrow && { side: "bottom" })} aria-label={label} style={width ? { width } : undefined}>
        {children}
      </MenuSubContent>
    </MenuSub>
  );
}
export const Line = () => <div className="menu-line" role="separator" />;

// Its rules, before there is a page (tip.tsx).
popover({ id: "", open: false }).destroy();

type PopProps = {
  trigger: ReactElement;
  disabled?: boolean;
  tip?: string;
  side?: Side;
  align?: "start" | "center" | "end";
  offset?: number;
  shift?: number;
  sheet?: boolean;
  className?: string;
  label: string;
  onOpenChange?: (open: boolean) => void;
  refocus?: () => HTMLElement | null;
  focus?: "auto" | "content" | "none" | (() => HTMLElement | null);
  children: ReactNode | ((close: () => void) => ReactNode);
};

/** A panel opened from a control: anything that isn't a list of rows. `children` may be a function of what closes it. `sheet`: from the foot of the page. */
export function Pop(props: PopProps) {
  if (props.tip) return <PopMade {...props} />;
  return (
    <Reached button={props.trigger} says={closed("dialog", props.disabled)}>
      {(trigger) => <PopMade {...props} trigger={trigger} />}
    </Reached>
  );
}

function PopMade({ trigger, disabled, tip, side = "bottom", align = "center", offset = 7, shift = 0, sheet, className, label, onOpenChange, refocus, focus = "content", children }: PopProps) {
  const [open, setOpen] = useState(false);
  const back = useBack();
  const to = refocus ?? back.refocus;
  const set = (next: boolean) => {
    back.onOpenChange(next);
    setOpen(next);
    onOpenChange?.(next);
  };
  const button = <PopoverTrigger render={trigger} disabled={disabled} focusableWhenDisabled onMouseDown={keep} />;
  return (
    <Popover
      open={open}
      onOpenChange={(next, { reason }) => {
        set(next);
        // At once: what is pressed may open a popup of its own, which comes back to what has the focus then.
        if (reason === "outside-press") to()?.focus({ preventScroll: true });
      }}
      presentation={sheet ? "sheet" : "popover"}
    >
      {tip ? <Tip label={tip}>{button}</Tip> : button}
      <PopoverContent className={cx("pop", className)} side={side} align={align} sideOffset={offset} alignOffset={shift} aria-label={label} initialFocus={focus} finalFocus={to}>
        {typeof children === "function" ? children(() => set(false)) : children}
      </PopoverContent>
    </Popover>
  );
}
