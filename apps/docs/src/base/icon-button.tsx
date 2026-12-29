import type { ButtonHTMLAttributes } from 'react';
import { Icon, type IconName } from './icon';
import { cx } from './shared/cx';

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** The glyph to show, unless a child glyph is given. */
  icon?: IconName;
  /** The accessible name. Required. */
  label: string;
  /** `ghost` for toolbars and rows, `tinted` for the one view toggle, `solid` or `accent` for a composer's primary action. Default `ghost`. */
  variant?: 'ghost' | 'tinted' | 'solid' | 'accent';
  /** Diameter: `sm` 24px, `md` 28px, `lg` 36px. Default `md`. */
  size?: 'sm' | 'md' | 'lg';
  /** Icon size in pixels. Defaults to 14, 16 or 18 by `size`. */
  iconSize?: number;
  /** Makes it a toggle and says whether it is on. */
  pressed?: boolean;
}

/** A round, icon-only button. */
export function IconButton({ variant, size, icon, iconSize, label, pressed, className, children, ...rest }: IconButtonProps) {
  const s = size || 'md';
  const px = iconSize || (s === 'sm' ? 14 : s === 'lg' ? 18 : 16);
  return (
    <button
      type="button"
      aria-label={label}
      {...rest}
      aria-pressed={pressed == null ? undefined : !!pressed}
      className={cx('os-iconbtn', 'os-iconbtn-' + (variant || 'ghost'), 'os-iconbtn-' + s, className)}
    >
      {children != null ? children : icon ? <Icon name={icon} size={px} /> : null}
    </button>
  );
}
