import type { CSSProperties, ReactNode } from 'react';
import { Icon, type IconName } from './icon';
import { cx } from './shared/cx';

export interface MenuProps {
  /** Width of the menu, in pixels or any CSS width. */
  width?: number | string;
  /** Accessible name. */
  label?: string;
  /** MenuItems, MenuSeparators and MenuLabels. */
  children?: ReactNode;
  /** Extra class names for the menu. */
  className?: string;
  /** Inline styles for the menu. Position and open or close are yours. */
  style?: CSSProperties;
}

/** A floating list of actions. */
export function Menu({ width, label, children, className, style }: MenuProps) {
  return (
    <div className={cx('os-menu', className)} role="menu" aria-label={label} style={{ width, ...style }}>
      {children}
    </div>
  );
}

export interface MenuItemProps {
  /** The 16px icon before the label. */
  icon?: IconName;
  /** A node in place of the icon, such as an Avatar. */
  media?: ReactNode;
  /** A second line under the label; makes the row 46px. */
  description?: ReactNode;
  /** The row's keyboard shortcut. */
  shortcut?: string;
  /** A value or note at the end of the row. */
  trailing?: ReactNode;
  /** An icon at the end of the row. */
  trailingIcon?: IconName;
  /** Shows the chevron of a row that opens a submenu. */
  submenu?: boolean;
  /** Holds the hover look, for the row under the keyboard. */
  highlighted?: boolean;
  /** Dims the row and stops it responding. */
  disabled?: boolean;
  /** Called when the row is chosen. */
  onClick?: () => void;
  /** The label: a verb or a noun, sentence case. */
  children?: ReactNode;
  /** Extra class names for the row. */
  className?: string;
}

/** One row of a Menu. */
export function MenuItem({
  icon,
  media,
  description,
  shortcut,
  trailing,
  trailingIcon,
  submenu,
  highlighted,
  disabled,
  onClick,
  children,
  className,
}: MenuItemProps) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      data-highlighted={highlighted ? '' : undefined}
      className={cx('os-menu-item', description != null && 'os-menu-item-2', className)}
    >
      {media != null ? <span className="os-menu-media">{media}</span> : icon ? <Icon name={icon} size={16} /> : null}
      <span className="os-menu-text">
        <span className="os-menu-title">{children}</span>
        {description != null ? <span className="os-menu-desc">{description}</span> : null}
      </span>
      {trailing != null ? <span className="os-menu-trailing">{trailing}</span> : null}
      {shortcut ? <span className="os-menu-shortcut">{shortcut}</span> : null}
      {trailingIcon ? <Icon name={trailingIcon} size={14} className="os-menu-ticon" /> : null}
      {submenu ? <Icon name="arrow-right-01" size={14} className="os-menu-ticon" /> : null}
    </button>
  );
}

/** A hairline between groups of rows in a Menu. */
export function MenuSeparator() {
  return <div className="os-menu-sep" role="separator" />;
}

export interface MenuLabelProps {
  /** The heading's text. */
  children?: ReactNode;
}

/** A quiet heading inside a Menu. */
export function MenuLabel({ children }: MenuLabelProps) {
  return <div className="os-menu-label">{children}</div>;
}
