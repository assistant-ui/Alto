import type { ButtonHTMLAttributes } from 'react';
import { Icon, type IconName } from './Icon';
import { cx } from './shared/cx';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** `primary` is the one action a page is for, `secondary` the quieter peer, `ghost` sits in trays and toolbars,
      `outline` is the hairline pill for a second action on a page outside the app ("Log in"). Default `secondary`. */
  variant?: 'primary' | 'secondary' | 'ghost' | 'outline';
  /** Height: `sm` 28px, `md` 32px, `lg` 36px. Default `md`. */
  size?: 'sm' | 'md' | 'lg';
  /** Icon before the label. */
  icon?: IconName;
  /** Icon after the label: `arrow-down-01` when the button opens a Menu. */
  trailingIcon?: IconName;
  /** Fills the width of its column. */
  block?: boolean;
}

/** A pill for one named action. */
export function Button({ variant, size, icon, trailingIcon, block, className, children, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      className={cx('os-btn', 'os-btn-' + (variant || 'secondary'), 'os-btn-' + (size || 'md'), block && 'os-btn-block', className)}
    >
      {icon ? <Icon name={icon} size={16} /> : null}
      {children != null ? <span className="os-btn-label">{children}</span> : null}
      {trailingIcon ? <Icon name={trailingIcon} size={14} /> : null}
    </button>
  );
}
