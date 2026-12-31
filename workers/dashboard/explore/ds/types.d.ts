import type * as React from 'react';

/** A Hugeicons name in kebab case, e.g. 'arrow-down-01' (free stroke rounded set, @hugeicons/core-free-icons 4.4.0). `Icon.names` lists the ones the bundle carries. */
export type IconName = string;

export interface IconProps { name: IconName; size?: number; strokeWidth?: number; filled?: boolean; label?: string; className?: string; style?: React.CSSProperties }
/** One glyph from the icon set, in the colour of the text beside it. */
export declare function Icon(props: IconProps): React.ReactElement;

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> { variant?: 'primary' | 'secondary' | 'outline' | 'ghost'; size?: 'sm' | 'md' | 'lg'; icon?: IconName; trailingIcon?: IconName; block?: boolean }
/** A pill for one named action. */
export declare function Button(props: ButtonProps): React.ReactElement;

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> { icon?: IconName; label: string; variant?: 'ghost' | 'tinted' | 'solid' | 'accent'; size?: 'sm' | 'md' | 'lg'; iconSize?: number; pressed?: boolean }
/** A round, icon-only button. */
export declare function IconButton(props: IconButtonProps): React.ReactElement;

export interface SearchFieldProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'> { size?: 'md' | 'lg'; shortcut?: string }
/** A pill for finding things. */
export declare function SearchField(props: SearchFieldProps): React.ReactElement;

export interface KbdProps { tone?: 'default' | 'inverse'; children?: React.ReactNode; className?: string }
/** A keyboard shortcut. */
export declare function Kbd(props: KbdProps): React.ReactElement;

export interface CommandItem { id?: string; label: React.ReactNode; icon?: IconName; media?: React.ReactNode; hint?: string; shortcut?: string; /** Extra words SearchDialog matches on. */ keywords?: string[]; href?: string }
export interface SearchDialogProps { open: boolean; onClose: () => void; groups: { label?: string; items: CommandItem[] }[]; onSelect?: (item: CommandItem) => void; placeholder?: string; label?: string; /** false: show the groups as given, you filter them. */ filter?: boolean; filters?: string[]; filterTab?: string; onFilterChange?: (filter: string) => void; emptyLabel?: React.ReactNode; /** Splits the dialog in two: the list, and this for the active item. */ preview?: (item: CommandItem) => React.ReactNode; className?: string }
/** The CommandPalette as a dialog over scrim: filters as you type, ArrowUp/ArrowDown and Enter pick, Escape or a click outside closes, focus returns where it was. */
export declare function SearchDialog(props: SearchDialogProps): React.ReactElement | null;

export interface TooltipProps { shortcut?: string; children?: React.ReactNode; className?: string }
/** The name of an icon-only control. */
export declare function Tooltip(props: TooltipProps): React.ReactElement;

export interface CodeBlockProps { code?: string; children?: React.ReactNode; title?: React.ReactNode; language?: string; copy?: boolean; plain?: boolean; className?: string }
/** A block of code inside a message or a page, syntax highlighted, with a copy button. */
export declare function CodeBlock(props: CodeBlockProps): React.ReactElement;

export interface ListRowProps { title: React.ReactNode; description?: React.ReactNode; icon?: IconName; media?: React.ReactNode; action?: 'add' | 'more' | React.ReactNode; onAction?: () => void; className?: string }
/** A catalogue entry. */
export declare function ListRow(props: ListRowProps): React.ReactElement;

/* ---- Motion ---- */

export interface IconSwapProps { name: IconName; size?: number; filled?: boolean; label?: string; className?: string }
/** Two glyphs trading places in one slot. */
export declare function IconSwap(props: IconSwapProps): React.ReactElement;

export interface NavBarItem { label: React.ReactNode; description?: React.ReactNode; href?: string; current?: boolean; onClick?: (event: React.MouseEvent) => void }
export interface NavBarLink extends NavBarItem { /** Opens a glass panel (hover, click or ArrowDown); an accordion in the compact sheet. */ items?: NavBarItem[] }
export interface NavBarProps { brand?: React.ReactNode; brandHref?: string; links?: NavBarLink[]; actions?: React.ReactNode; /** Shown full width at the foot of the compact sheet; defaults to `actions`. */ sheetActions?: React.ReactNode; /** Adds a search icon button before the actions that opens a SearchDialog; ⌘K / Ctrl+K opens it too unless shortcut is false. */ search?: Omit<SearchDialogProps, 'open' | 'onClose'> & { shortcut?: boolean }; label?: string; sticky?: boolean; /** Width of the bar below which it turns compact. Default 768. */ breakpoint?: number;
  /** A floating glass pill pinned 8px from the top once the bar scrolls out of view: the page's name, a menu of its sections, and one action. */ pill?: { title?: React.ReactNode; icon?: IconName; sections?: { label: React.ReactNode; href?: string; current?: boolean; onClick?: (event: React.MouseEvent) => void }[]; action?: React.ReactNode }; className?: string }
/** The bar across the top of a page outside the app. */
export declare function NavBar(props: NavBarProps): React.ReactElement;

export interface FooterColumn { title: React.ReactNode; links: { label: React.ReactNode; href?: string; onClick?: (event: React.MouseEvent) => void }[] }
export interface CookieCategory { id: string; label: React.ReactNode; description?: React.ReactNode; /** Always on, shown checked and disabled. */ required?: boolean; defaultChecked?: boolean }
export interface CookieDialogProps { open: boolean; onClose: () => void; categories?: CookieCategory[]; value?: Record<string, boolean>; onChange?: (value: Record<string, boolean>) => void; title?: React.ReactNode; description?: React.ReactNode; learnMoreHref?: string; doneLabel?: React.ReactNode }
export interface LanguageOption { code: string; label: string; region?: string; /** The language's English name, also matched by search. */ english?: string }
export interface LanguagePickerProps { options: LanguageOption[]; value?: string; onChange?: (code: string) => void; autoDetected?: boolean; label?: string; searchPlaceholder?: string }
export interface FooterProps { brand?: React.ReactNode; brandHref?: string; description?: React.ReactNode;
  /** One column per entry; an array of groups stacks them in one column. */ columns?: (FooterColumn | FooterColumn[])[];
  note?: React.ReactNode; children?: React.ReactNode;
  /** A Cookies button in the bottom row that opens a CookieDialog. Pass {} for the default categories. */ cookies?: Omit<CookieDialogProps, 'open' | 'onClose'> & { label?: React.ReactNode; defaultValue?: Record<string, boolean> };
  /** A language button in the bottom row with a searchable list. */ language?: Omit<LanguagePickerProps, 'value' | 'onChange'> & { value?: string; defaultValue?: string; onChange?: (code: string) => void };
  className?: string; style?: React.CSSProperties }
/** The close of a page outside the app: name, link columns, bottom row. */
export declare function Footer(props: FooterProps): React.ReactElement;

declare global {
  interface Window {
    Alto: {
      NavBar: typeof NavBar; Footer: typeof Footer; Button: typeof Button; Icon: typeof Icon; IconSwap: typeof IconSwap; IconButton: typeof IconButton; ListRow: typeof ListRow; Tooltip: typeof Tooltip; CodeBlock: typeof CodeBlock; SearchDialog: typeof SearchDialog; SearchField: typeof SearchField; Kbd: typeof Kbd;
    };
  }
}
