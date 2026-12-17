import type { ComponentProps, ReactNode } from "react";
import { Icon, type IconName } from "./Icon";
import { Tooltip } from "./Tooltip";

type ButtonProps = ComponentProps<"button"> & { icon?: IconName };

/** The ink pill (Home's Add), or with className "secondary" the quiet one; dialog footers' native buttons share its look (styles.css). */
export function Button({ icon, className = "", children, ...props }: ButtonProps) {
  return (
    <button type="button" {...props} className={`button ${className}`.trim()}>
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

type IconButtonProps = ComponentProps<"button"> & {
  label: string;
  size?: "sm" | "lg";
  icon?: IconName;
  /** Its name as a tooltip under it (Tooltip.tsx), and the shortcut shown in it. */
  tip?: ReactNode;
  shortcut?: string;
};

export function IconButton({ label, size = "lg", icon, tip, shortcut, className = "", children, ...props }: IconButtonProps) {
  const button = (
    <button type="button" {...props} aria-label={label} className={`icon-button icon-button-${size} ${className}`.trim()}>
      {children ?? (icon && <Icon name={icon} size={size === "sm" ? 14 : 18} />)}
    </button>
  );
  // Under it, as the design system's own toolbars have theirs.
  return tip == null ? button : <Tooltip trigger={button} shortcut={shortcut} side="bottom">{tip}</Tooltip>;
}
