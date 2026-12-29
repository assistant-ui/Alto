import type { ComponentProps, ReactNode } from "react";
import { Icon, type IconName } from "./icon";
import { Tooltip } from "./tooltip";

/** The ink pill; with className "secondary", the quiet one. The native buttons in a dialog's footer share it (dialog.tsx), and a link that is one (welcome.tsx). */
export const pillButton = "button inline-flex items-center justify-center gap-1.5 h-auto py-1.5 px-4 border-0 rounded-full text-ui leading-ui font-book bg-solid text-background flex-none min-h-8 whitespace-nowrap [transition:background-color_150ms_ease-in-out] [&:is(:hover,_[aria-expanded='true']):not(:disabled)]:bg-foreground [&.secondary]:bg-muted [&.secondary]:text-inherit [&.secondary:hover:not(:disabled)]:bg-muted [&.secondary:hover:not(:disabled)]:[box-shadow:inset_0_0_0_100vmax_var(--hover)] focus-visible:[outline:2px_solid_var(--fg)] focus-visible:outline-offset-2 motion-reduce:[transition:none]!";

/**
 * A round, icon-only button (the design system's IconButton, ghost): pressed, or with its menu open, it holds the hover
 * disc; in a header bar (.float-bar) it is the bar's. A blue dot on its corner (data-badge): something it sets is on
 * (Developer's filters); it lands with a small bounce and leaves quicker. Its size is IconButton's.
 */
export const iconButton = "icon-button [.float-bar_&]:size-7 [.float-bar_&]:rounded-[50%] [.float-bar_&]:text-(color:--bar-icon) [.float-bar_&]:[transition:background-color_80ms_ease-out] [.float-bar_&_svg]:size-4 [.float-bar_&:is(:hover,_[aria-expanded='true']):not(:disabled)]:bg-(color:--bar-hover) [.float-bar_&:is(:hover,_[aria-expanded='true']):not(:disabled)]:text-(color:--bar-icon) [.float-bar_&:active:not(:disabled)]:bg-(color:--bar-press) [.float-bar_&:disabled]:opacity-40 [.float-bar_&:disabled]:pointer-events-none [.float-bar_&[aria-pressed='true']:not(:disabled)]:bg-kit-tint [.float-bar_&[aria-pressed='true']:not(:disabled)]:text-kit-on-tint [.float-bar_&[aria-pressed='true']:is(:hover,_:focus-visible):not(:disabled)]:bg-kit-tint-2 [.float-bar_&[aria-pressed='true']:is(:hover,_:focus-visible):not(:disabled)]:text-kit-on-tint focus-visible:[outline:2px_solid_var(--fg)] focus-visible:outline-offset-2 relative flex-none inline-flex items-center justify-center p-0 border-none rounded-[50%] [background:none] text-ink-secondary [transition:background-color_150ms_ease-in-out,color_150ms_ease-in-out] [&:hover:not(:disabled)]:bg-hover [&:hover:not(:disabled)]:text-ink aria-expanded:bg-hover aria-expanded:text-ink data-badge:before:content-[''] data-badge:before:absolute data-badge:before:top-[5px] data-badge:before:right-[5px] data-badge:before:w-2 data-badge:before:h-2 data-badge:before:rounded-[50%] data-badge:before:bg-badge data-badge:before:[box-shadow:0_0_0_2px_var(--bg)] data-badge:before:[transform:scale(0)] data-badge:before:[transition:transform_150ms_ease-in-out] data-[badge=on]:[&::before]:[transform:scale(1)] data-[badge=on]:[&::before]:[transition:transform_250ms_cubic-bezier(0.34,1.36,0.64,1)] motion-reduce:[transition:none]! motion-reduce:[&::before]:[transition:none]! motion-reduce:[&::after]:[transition:none]!";

/** A quiet button: words in the muted ink, the hover's wash under the pointer; a danger one turns red there. */
export const ghostButton = "ghost h-7 inline-flex items-center py-0 px-2.5 border border-transparent bg-transparent text-muted-foreground font-normal no-underline rounded-full hover:text-foreground hover:bg-hover [&.danger:hover]:text-danger";

/** Button with `ghost`: the quiet look at the pill's size. */
const ghostPill = "button ghost inline-flex items-center justify-center gap-1.5 h-7 min-h-8 py-0 px-2.5 border border-transparent rounded-full text-ui leading-ui font-normal bg-transparent text-muted-foreground no-underline flex-none whitespace-nowrap [transition:background-color_150ms_ease-in-out] hover:text-foreground hover:bg-hover focus-visible:[outline:2px_solid_var(--fg)] focus-visible:outline-offset-2 motion-reduce:[transition:none]!";

/** Button with `outlined`: a line around the page's ground, or around `--button-ground`, its words in the normal weight. */
const outlinedPill = "button outlined inline-flex items-center justify-center gap-1.5 h-auto py-1.5 px-3.5 border-0 rounded-full text-ui leading-ui font-normal bg-(color:--button-ground,transparent) text-foreground [box-shadow:inset_0_0_0_1px_var(--border)] flex-none min-h-8 whitespace-nowrap [transition:background-color_150ms_ease-in-out] hover:bg-hover focus-visible:[outline:2px_solid_var(--fg)] focus-visible:outline-offset-2 motion-reduce:[transition:none]!";

type ButtonProps = ComponentProps<"button"> & { icon?: IconName; ghost?: boolean; outlined?: boolean };

/** The ink pill (Home's Add); with className "secondary" the filled quiet one, with `ghost` the plain quiet one, with `outlined` the one beside a filled one. */
export function Button({ icon, ghost, outlined, className = "", children, ...props }: ButtonProps) {
  return (
    <button type="button" {...props} className={`${ghost ? ghostPill : outlined ? outlinedPill : pillButton} ${className}`.trim()}>
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

type IconButtonProps = ComponentProps<"button"> & {
  label: string;
  /** `md`: the kit's own (.ib), which the sidebar's rows are made for. */
  size?: "sm" | "md" | "lg";
  icon?: IconName;
  /** Its name as a tooltip under it (tooltip.tsx), and the shortcut shown in it. */
  tip?: ReactNode;
  shortcut?: string;
};

export function IconButton({ label, size = "lg", icon, tip, shortcut, className = "", children, ...props }: IconButtonProps) {
  const button = (
    <button type="button" {...props} aria-label={label} className={`${iconButton} ${{ sm: "size-6", md: "size-7", lg: "size-9" }[size]} ${className}`.trim()}>
      {children ?? (icon && <Icon name={icon} size={{ sm: 14, md: 16, lg: 18 }[size]} />)}
    </button>
  );
  // Under it, as the design system's own toolbars have theirs. None while it is disabled: the pointer goes through it, and the keyboard past it.
  return tip == null || props.disabled ? button : <Tooltip trigger={button} shortcut={shortcut} side="bottom">{tip}</Tooltip>;
}
