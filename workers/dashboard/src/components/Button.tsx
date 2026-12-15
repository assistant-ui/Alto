import type { ComponentProps } from "react";
import { Icon, type IconName } from "./Icon";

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
};

export function IconButton({ label, size = "lg", icon, className = "", children, ...props }: IconButtonProps) {
  return (
    <button type="button" {...props} aria-label={label} className={`icon-button icon-button-${size} ${className}`.trim()}>
      {children ?? (icon && <Icon name={icon} size={size === "sm" ? 14 : 18} />)}
    </button>
  );
}
