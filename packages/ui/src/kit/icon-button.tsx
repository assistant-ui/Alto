import type { ButtonHTMLAttributes } from "react";
import { Icon, type AnyIcon } from "./icons";
import { IconSwap } from "./icon-swap";
import { cx } from "./cx";
import { keep } from "./keep";
import { type Side, Tip } from "./tip";

type ButtonProps = { icon: AnyIcon; label: string; on?: boolean; fresh?: boolean; swap?: boolean; size?: number } & ButtonHTMLAttributes<HTMLButtonElement>;

/** An IconButton's button alone, for where its tip comes later. A call, not a component: what is around it is around the button itself. */
export const iconButton = ({ icon, label, on, fresh, swap, size, className, disabled, onClick, ...props }: ButtonProps) => (
  <button type="button" className={cx("ib", fresh && "is-on is-fresh", className)} aria-label={label} aria-pressed={on} aria-disabled={disabled || undefined} onMouseDown={keep} onClick={disabled ? undefined : onClick} {...props}>
    {swap ? <IconSwap name={icon} size={size} /> : <Icon name={icon} size={size} />}
  </button>
);

/**
 * A round icon button. `on`: it is a switch, and whether it is on. `fresh`: something new is behind it, so it is blue with a
 * dot; its label says what. `swap`: its icon changes as it is pressed, and one blurs into the other. A disabled one still takes the keyboard's focus, so its
 * tooltip can say what it is.
 */
export function IconButton({ shortcut, side, ...props }: { shortcut?: string; side?: Side } & ButtonProps) {
  return (
    <Tip label={props.label} shortcut={shortcut} side={side}>
      {iconButton(props)}
    </Tip>
  );
}
