import type { ReactElement, ReactNode } from 'react';
import {
  Menu as MenuRoot,
  MenuCheckboxItem,
  MenuContent,
  MenuItem as MenuRow,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from '@ui-sdk/react/menu';
import { Icon, type IconName } from './Icon';
import { cx } from './shared/cx';

export interface DropdownMenuProps {
  /** The control that opens the menu: a Button, an IconButton or any element that passes its props to a button. */
  trigger: ReactElement;
  /** Width of the menu, in pixels or any CSS width. Default: as wide as its rows, at least 180px. */
  width?: number | string;
  /** Which side of the trigger it opens on. Default bottom. */
  side?: 'top' | 'right' | 'bottom' | 'left';
  /** Which edge of the trigger it lines up with. Default start. */
  align?: 'start' | 'center' | 'end';
  /** Whether it is open. Pass it with onOpenChange to own it yourself. */
  open?: boolean;
  /** Whether it starts open, when uncontrolled. */
  defaultOpen?: boolean;
  /** Called when it opens or closes. */
  onOpenChange?: (open: boolean) => void;
  /** Accessible name of the menu. */
  label?: string;
  /** DropdownItems, DropdownCheckItems, DropdownRadioGroups, DropdownSubs, and Menu's MenuLabel and MenuSeparator. */
  children?: ReactNode;
  /** Extra class names for the menu. */
  className?: string;
}

/** appOS's Menu, opened from a trigger. Opening, placing, the keyboard and the roles come from UI SDK's Menu. */
export function DropdownMenu({ trigger, width, side = 'bottom', align = 'start', open, defaultOpen, onOpenChange, label, children, className }: DropdownMenuProps) {
  return (
    <MenuRoot open={open} defaultOpen={defaultOpen} onOpenChange={(next) => onOpenChange?.(next)}>
      <MenuTrigger render={trigger} />
      <MenuContent className={cx('os-menu os-drop', className)} side={side} align={align} sideOffset={6} aria-label={label} style={width != null ? { width } : undefined}>
        {children}
      </MenuContent>
    </MenuRoot>
  );
}

interface RowParts {
  /** The 16px icon before the label. */
  icon?: IconName;
  /** A node in place of the icon, such as an Avatar or a Logo. */
  media?: ReactNode;
  /** A second line under the label. */
  description?: ReactNode;
  /** A value or note at the end of the row. */
  trailing?: ReactNode;
  /** The row's keyboard shortcut, as shown: `⌘K`. */
  shortcut?: string;
  /** The label, sentence case. */
  children?: ReactNode;
}

function rowClass(description: ReactNode, className?: string, danger?: boolean) {
  return cx('os-menu-item os-drop-item', description != null && 'os-menu-item-2', danger && 'is-danger', className);
}

function RowBody({ icon, media, description, trailing, shortcut, children }: RowParts) {
  return (
    <>
      {media != null ? <span className="os-menu-media">{media}</span> : icon ? <Icon name={icon} size={16} /> : null}
      <span className="os-menu-text">
        <span className="os-menu-title">{children}</span>
        {description != null ? <span className="os-menu-desc">{description}</span> : null}
      </span>
      {trailing != null ? <span className="os-menu-trailing os-drop-trailing">{trailing}</span> : null}
      {shortcut ? <span className="os-menu-shortcut">{shortcut}</span> : null}
    </>
  );
}

export interface DropdownItemProps extends RowParts {
  /** An icon at the end of the row, such as `arrow-up-right-01` on a row that leaves the app. */
  trailingIcon?: IconName;
  /** Makes the row a link that opens in a new tab. */
  href?: string;
  /** Sets the row in the danger ink, for Delete. */
  danger?: boolean;
  /** Dims the row and stops it responding. */
  disabled?: boolean;
  /** Keeps the menu open after the row is chosen. */
  keepOpen?: boolean;
  /** Called when the row is chosen. */
  onSelect?: () => void;
  /** Extra class names for the row. */
  className?: string;
}

/** One action in a DropdownMenu. */
export function DropdownItem({ trailingIcon, href, danger, disabled, keepOpen, onSelect, className, ...parts }: DropdownItemProps) {
  return (
    <MenuRow
      className={rowClass(parts.description, className, danger)}
      disabled={disabled}
      closeOnSelect={keepOpen ? false : undefined}
      onSelect={() => onSelect?.()}
      render={href ? <a href={href} target="_blank" rel="noreferrer" /> : undefined}
    >
      <RowBody {...parts} />
      {trailingIcon ? <Icon name={trailingIcon} size={14} className="os-menu-ticon" /> : null}
    </MenuRow>
  );
}

export interface DropdownCheckItemProps extends RowParts {
  /** Identifies the row. */
  value: string;
  /** Whether it is on. Pass it with onChange to own it yourself. */
  checked?: boolean;
  /** Whether it starts on, when uncontrolled. */
  defaultChecked?: boolean;
  /** Called with the new state when the row is chosen. */
  onChange?: (checked: boolean) => void;
  /** What shows the state at the end of the row: a tick, or the look of a Switch. Default `tick`. */
  indicator?: 'tick' | 'switch';
  /** Dims the row and stops it responding. */
  disabled?: boolean;
  /** Extra class names for the row. */
  className?: string;
}

/** An on/off row in a DropdownMenu. The menu stays open, so several can be set in one visit. */
export function DropdownCheckItem({ value, checked, defaultChecked, onChange, indicator = 'tick', disabled, className, ...parts }: DropdownCheckItemProps) {
  return (
    <MenuCheckboxItem
      value={value}
      className={rowClass(parts.description, className)}
      checked={checked}
      defaultChecked={defaultChecked}
      disabled={disabled}
      onCheckedChange={(next) => onChange?.(next)}
    >
      <RowBody {...parts} />
      {indicator === 'switch' ? (
        <span className="os-switch os-drop-switch" aria-hidden="true">
          <span className="os-switch-thumb" />
        </span>
      ) : (
        <MenuItemIndicator keepMounted className="os-drop-check">
          <Icon name="tick-02" size={16} />
        </MenuItemIndicator>
      )}
    </MenuCheckboxItem>
  );
}

export interface DropdownRadioGroupProps {
  /** The chosen value. Pass it with onChange to own the choice yourself. */
  value?: string;
  /** The value chosen at first, when uncontrolled. */
  defaultValue?: string;
  /** Called with the new value when a row is chosen. */
  onChange?: (value: string) => void;
  /** Accessible name of the group. */
  label?: string;
  /** DropdownRadioItems, and a MenuLabel if the group has a heading. */
  children?: ReactNode;
}

/** A set of rows in a DropdownMenu of which one is chosen. */
export function DropdownRadioGroup({ value, defaultValue, onChange, label, children }: DropdownRadioGroupProps) {
  return (
    <MenuRadioGroup className="os-drop-group" aria-label={label} value={value} defaultValue={defaultValue} onValueChange={(next) => onChange?.(String(next))}>
      {children}
    </MenuRadioGroup>
  );
}

export interface DropdownRadioItemProps extends RowParts {
  /** What the group reports when this row is chosen. */
  value: string;
  /** Closes the menu once the row is chosen. Default: the menu stays open. */
  closeOnSelect?: boolean;
  /** Dims the row and stops it responding. */
  disabled?: boolean;
  /** Extra class names for the row. */
  className?: string;
}

/** One choice in a DropdownRadioGroup, with a tick at its end while chosen. */
export function DropdownRadioItem({ value, closeOnSelect, disabled, className, ...parts }: DropdownRadioItemProps) {
  return (
    <MenuRadioItem value={value} className={rowClass(parts.description, className)} disabled={disabled} closeOnSelect={closeOnSelect}>
      <RowBody {...parts} />
      <MenuItemIndicator keepMounted className="os-drop-check">
        <Icon name="tick-02" size={16} />
      </MenuItemIndicator>
    </MenuRadioItem>
  );
}

export interface DropdownSubProps {
  /** The row's label. */
  label: ReactNode;
  /** The 16px icon before the label. */
  icon?: IconName;
  /** A value or note before the chevron, such as the current choice. */
  trailing?: ReactNode;
  /** Width of the submenu, in pixels or any CSS width. */
  width?: number | string;
  /** The submenu's rows. */
  children?: ReactNode;
  /** Extra class names for the submenu. */
  className?: string;
}

/** A row in a DropdownMenu that opens a submenu beside it. */
export function DropdownSub({ label, icon, trailing, width, children, className }: DropdownSubProps) {
  return (
    <MenuSub>
      <MenuSubTrigger className={rowClass(null)}>
        <RowBody icon={icon} trailing={trailing}>
          {label}
        </RowBody>
        <Icon name="arrow-right-01" size={14} className="os-menu-ticon" />
      </MenuSubTrigger>
      <MenuSubContent className={cx('os-menu os-drop', className)} sideOffset={8} style={width != null ? { width } : undefined}>
        {children}
      </MenuSubContent>
    </MenuSub>
  );
}
