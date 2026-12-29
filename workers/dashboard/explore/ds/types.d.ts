import type * as React from 'react';

/** A Hugeicons name in kebab case, e.g. 'pencil-edit-02' (free stroke rounded set, @hugeicons/core-free-icons 4.4.0). `Icon.names` lists the ones the bundle carries. */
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

export interface SegmentedControlProps { options: { value: string; label: React.ReactNode }[]; value?: string; defaultValue?: string; onChange?: (value: string) => void; label?: string; className?: string }
/** Two or three modes of the same surface. */
export declare function SegmentedControl(props: SegmentedControlProps): React.ReactElement;

export type TabsItem = { value: string; label: React.ReactNode; menu?: boolean; onClick?: () => void } | { divider: true };
export interface TabsProps { items: TabsItem[]; value?: string; defaultValue?: string; onChange?: (value: string) => void; label?: string; className?: string }
/** Pill filters above a grid or list. */
export declare function Tabs(props: TabsProps): React.ReactElement;

export interface TabStripProps { tabs: { id: string; label: string; icon?: IconName }[]; value?: string; defaultValue?: string; onChange?: (id: string) => void; onClose?: (id: string) => void; onAdd?: () => void; actions?: React.ReactNode; label?: string; className?: string }
/** Document tabs across the top of a side panel. */
export declare function TabStrip(props: TabStripProps): React.ReactElement;

export interface NavItemProps extends React.ButtonHTMLAttributes<HTMLButtonElement> { icon?: IconName; selected?: boolean; trailing?: React.ReactNode }
/** One destination in the sidebar. */
export declare function NavItem(props: NavItemProps): React.ReactElement;

export interface SidebarSectionProps { label: React.ReactNode; collapsible?: boolean; action?: React.ReactNode; children?: React.ReactNode; className?: string }
/** A labelled group of ThreadItems in the sidebar. */
export declare function SidebarSection(props: SidebarSectionProps): React.ReactElement;

export interface ThreadItemProps extends React.ButtonHTMLAttributes<HTMLButtonElement> { selected?: boolean; busy?: boolean; trailing?: React.ReactNode }
/** One conversation in the sidebar. */
export declare function ThreadItem(props: ThreadItemProps): React.ReactElement;

export interface AppShellProps { sidebar: React.ReactNode; children?: React.ReactNode; className?: string; style?: React.CSSProperties }
/** The window: a ground sidebar and one surface panel. */
export declare function AppShell(props: AppShellProps): React.ReactElement;

export interface ComposerProps { placeholder?: string; label?: string; value?: string; defaultValue?: string; onChange?: (value: string) => void; onSubmit?: (value: string) => void; busy?: boolean; onStop?: () => void; meta?: React.ReactNode; tray?: React.ReactNode; layout?: 'stacked' | 'inline'; accent?: boolean; voice?: boolean; mic?: boolean; rows?: number; onAdd?: () => void; onDictate?: () => void; onVoice?: () => void; className?: string }
/** Where every request starts. */
export declare function Composer(props: ComposerProps): React.ReactElement;

export interface SearchFieldProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'> { size?: 'md' | 'lg'; shortcut?: string }
/** A pill for finding things. */
export declare function SearchField(props: SearchFieldProps): React.ReactElement;

export interface ResultItem { id?: string; title: React.ReactNode; detail?: string; icon?: IconName; media?: React.ReactNode }
export interface ResultListProps { items: ResultItem[]; activeId?: string; onSelect?: (item: ResultItem) => void; label?: string; className?: string }
/** Suggestions under a large SearchField. */
export declare function ResultList(props: ResultListProps): React.ReactElement;

export interface KbdProps { tone?: 'default' | 'inverse'; children?: React.ReactNode; className?: string }
/** A keyboard shortcut. */
export declare function Kbd(props: KbdProps): React.ReactElement;

export interface MenuProps { width?: number | string; label?: string; children?: React.ReactNode; className?: string; style?: React.CSSProperties }
/** A floating list of actions. */
export declare function Menu(props: MenuProps): React.ReactElement;
export interface MenuItemProps { icon?: IconName; media?: React.ReactNode; description?: React.ReactNode; shortcut?: string; trailing?: React.ReactNode; trailingIcon?: IconName; submenu?: boolean; highlighted?: boolean; disabled?: boolean; onClick?: () => void; children?: React.ReactNode; className?: string }
export declare function MenuItem(props: MenuItemProps): React.ReactElement;
export declare function MenuSeparator(): React.ReactElement;
export declare function MenuLabel(props: { children?: React.ReactNode }): React.ReactElement;

export interface CommandItem { id?: string; label: React.ReactNode; icon?: IconName; media?: React.ReactNode; hint?: string; shortcut?: string; /** Extra words SearchDialog matches on. */ keywords?: string[]; href?: string }
export interface CommandPaletteProps { placeholder?: string; label?: string; groups: { label?: string; items: CommandItem[] }[]; activeId?: string; onSelect?: (item: CommandItem) => void; query?: string; defaultQuery?: string; onQueryChange?: (query: string) => void; filters?: string[]; filter?: string; defaultFilter?: string; onFilterChange?: (filter: string) => void; /** Shown when every group is empty. */ empty?: React.ReactNode; /** A glyph before the field. */ icon?: IconName; /** Beside the list: what the active item is. null keeps the side, empty. */ preview?: React.ReactNode; className?: string }
export interface SearchDialogProps { open: boolean; onClose: () => void; groups: { label?: string; items: CommandItem[] }[]; onSelect?: (item: CommandItem) => void; placeholder?: string; label?: string; /** false: show the groups as given, you filter them. */ filter?: boolean; filters?: string[]; filterTab?: string; onFilterChange?: (filter: string) => void; emptyLabel?: React.ReactNode; /** Splits the dialog in two: the list, and this for the active item. */ preview?: (item: CommandItem) => React.ReactNode; className?: string }
/** The CommandPalette as a dialog over scrim: filters as you type, ArrowUp/ArrowDown and Enter pick, Escape or a click outside closes, focus returns where it was. */
export declare function SearchDialog(props: SearchDialogProps): React.ReactElement | null;
/** Search and commands in one dialog. */
export declare function CommandPalette(props: CommandPaletteProps): React.ReactElement;

export interface TooltipProps { shortcut?: string; children?: React.ReactNode; className?: string }
/** The name of an icon-only control. */
export declare function Tooltip(props: TooltipProps): React.ReactElement;

export interface MessageProps { role?: 'user' | 'assistant'; variant?: 'bubble' | 'plain'; children?: React.ReactNode; className?: string }
/** One turn of a conversation. */
export declare function Message(props: MessageProps): React.ReactElement;
export declare function Timestamp(props: { children?: React.ReactNode }): React.ReactElement;
/** Inline code, syntax highlighted. Pass `plain` to leave it ink. */
export declare function Code(props: { children?: React.ReactNode; plain?: boolean; className?: string }): React.ReactElement;
export interface CodeBlockProps { code?: string; children?: React.ReactNode; title?: React.ReactNode; language?: string; copy?: boolean; plain?: boolean; className?: string }
/** A block of code inside a message or a page, syntax highlighted, with a copy button. */
export declare function CodeBlock(props: CodeBlockProps): React.ReactElement;
export interface LoginProvider { id: string; label: React.ReactNode; icon?: IconName }
export interface LoginFormProps { title?: React.ReactNode; description?: React.ReactNode; providers?: LoginProvider[] | null; onProvider?: (id: string) => void; email?: string; defaultEmail?: string; onEmailChange?: (email: string) => void; onSubmit?: (email: string) => void; emailLabel?: React.ReactNode; placeholder?: string; hint?: React.ReactNode | null; error?: string | null; busy?: boolean; busyLabel?: React.ReactNode; submitLabel?: React.ReactNode; orLabel?: React.ReactNode; terms?: React.ReactNode; termsError?: React.ReactNode; agreed?: boolean; defaultAgreed?: boolean; onAgreedChange?: (agreed: boolean) => void; footer?: React.ReactNode; onClose?: () => void; dialog?: boolean; className?: string; style?: React.CSSProperties }
/** Sign in or sign up: provider buttons, an emailed-code field and one primary action. */
export declare function LoginForm(props: LoginFormProps): React.ReactElement;
/** The tokenizer every code surface uses: returns React nodes with `hs-tok-*` spans. */
export declare function highlight(code: string): React.ReactNode[];

export interface ActivityLogProps { title: React.ReactNode; icon?: IconName; media?: React.ReactNode; defaultOpen?: boolean; children?: React.ReactNode; className?: string }
/** What the assistant did between its messages. */
export declare function ActivityLog(props: ActivityLogProps): React.ReactElement;
export interface ActivityStepProps { icon?: IconName; media?: React.ReactNode; busy?: boolean; children?: React.ReactNode }
export declare function ActivityStep(props: ActivityStepProps): React.ReactElement;

export interface SuggestionRowProps extends React.ButtonHTMLAttributes<HTMLButtonElement> { icon?: IconName; media?: React.ReactNode }
/** A ready-made request under the Composer. */
export declare function SuggestionRow(props: SuggestionRowProps): React.ReactElement;

export interface TileProps extends React.ButtonHTMLAttributes<HTMLButtonElement> { icon?: IconName; label?: React.ReactNode }
/** A quick-create shortcut. */
export declare function Tile(props: TileProps): React.ReactElement;

export interface FileCardProps extends React.ButtonHTMLAttributes<HTMLButtonElement> { name: string; icon?: IconName; preview?: React.ReactNode; tone?: 'highlight' }
/** A file in a grid. */
export declare function FileCard(props: FileCardProps): React.ReactElement;

export interface ListRowProps { title: React.ReactNode; description?: React.ReactNode; icon?: IconName; media?: React.ReactNode; action?: 'add' | 'more' | React.ReactNode; onAction?: () => void; className?: string }
/** A catalogue entry. */
export declare function ListRow(props: ListRowProps): React.ReactElement;

export interface PlaceCardProps { title: string; image?: string; icon?: IconName; rating?: string | number; kind?: string; price?: string; status?: string; open?: boolean; className?: string }
/** A place on a map. */
export declare function PlaceCard(props: PlaceCardProps): React.ReactElement;

export interface RatingPinProps { value: string | number; className?: string }
/** A place marker on a map. */
export declare function RatingPin(props: RatingPinProps): React.ReactElement;

export interface TimelineProps { items: { label: React.ReactNode; meta?: React.ReactNode }[]; className?: string }
/** A short dated list, newest first. */
export declare function Timeline(props: TimelineProps): React.ReactElement;

export interface ProfileCardProps { name: string; status?: React.ReactNode; avatar?: React.ReactNode; actions?: { icon?: IconName; label: string; onClick?: () => void }[]; width?: number | string; children?: React.ReactNode; className?: string }
/** Everything about one contact or agent in a popover. */
export declare function ProfileCard(props: ProfileCardProps): React.ReactElement;

export interface FieldProps { label: React.ReactNode; children?: React.ReactNode; className?: string }
/** A read-only fact in a side panel. */
export declare function Field(props: FieldProps): React.ReactElement;

export interface AvatarProps { name: string; src?: string; size?: number; tone?: 'solid' | 'soft'; className?: string }
/** A person or agent as a disc. */
export declare function Avatar(props: AvatarProps): React.ReactElement;

export interface StatusDotProps { tone?: 'online' | 'offline'; label?: string; className?: string }
/** Whether a device or person is reachable. */
export declare function StatusDot(props: StatusDotProps): React.ReactElement;

export interface SpinnerProps { size?: number; label?: string; className?: string }
/** Work in progress. */
export declare function Spinner(props: SpinnerProps): React.ReactElement;

/* ---- Motion ---- */

export interface NumberPopProps { value: number | string; className?: string }
/** A number whose changed digits pop in. */
export declare function NumberPop(props: NumberPopProps): React.ReactElement;

export interface TextSwapProps { children: string; className?: string }
/** A label that changes in place. */
export declare function TextSwap(props: TextSwapProps): React.ReactElement;

export interface IconSwapProps { name: IconName; size?: number; filled?: boolean; label?: string; className?: string }
/** Two glyphs trading places in one slot. */
export declare function IconSwap(props: IconSwapProps): React.ReactElement;

export interface GooeyPlusProps { actions: { icon: IconName; label: string; onClick?: () => void }[]; label?: string; open?: boolean; defaultOpen?: boolean; onOpenChange?: (open: boolean) => void; closeOnSelect?: boolean; className?: string }
/** A plus that splits into its actions like droplets. */
export declare function GooeyPlus(props: GooeyPlusProps): React.ReactElement;

export interface AvatarGroupProps { people: { name: string; src?: string }[]; size?: number; max?: number; label?: string; className?: string }
/** A row of overlapping Avatars that reacts to the pointer. */
export declare function AvatarGroup(props: AvatarGroupProps): React.ReactElement;

export interface CardStackProps { children?: React.ReactNode; width?: number; height?: number; className?: string }
/** A tidy pile of cards that fans out on hover. */
export declare function CardStack(props: CardStackProps): React.ReactElement;

export interface TextFieldProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'defaultValue' | 'onChange'> { label?: React.ReactNode; value?: string; defaultValue?: string; onChange?: (value: string) => void; error?: string | null; shakeKey?: number | string; shakeOnMount?: boolean; hint?: React.ReactNode; icon?: IconName; clearable?: boolean; onClear?: () => void }
/** A one-line text input: shakes on error, dissolves its text when cleared. */
export declare function TextField(props: TextFieldProps): React.ReactElement;

export interface SkeletonProps { width?: number | string; height?: number | string; radius?: number | string; circle?: boolean; className?: string; style?: React.CSSProperties }
export declare function Skeleton(props: SkeletonProps): React.ReactElement;
export interface SkeletonRevealProps { loading: boolean; skeleton: React.ReactNode; children?: React.ReactNode; className?: string }
/** A placeholder that gives way to the real thing. */
export declare function SkeletonReveal(props: SkeletonRevealProps): React.ReactElement;

export interface TextRevealProps { children?: React.ReactNode; by?: 'line' | 'word'; as?: string; className?: string }
/** Stacked lines that rise in one after another. */
export declare function TextReveal(props: TextRevealProps): React.ReactElement;

export interface ShimmerTextProps { children?: React.ReactNode; className?: string }
/** Muted text with a band of light passing through it. */
export declare function ShimmerText(props: ShimmerTextProps): React.ReactElement;

export interface OrganicShimmerProps { children: string; className?: string }
/** Light rolling through the letters as an uneven wave. */
export declare function OrganicShimmer(props: OrganicShimmerProps): React.ReactElement;

export interface MorphMenuProps { label: React.ReactNode; icon?: IconName; width?: number; open?: boolean; defaultOpen?: boolean; onOpenChange?: (open: boolean) => void; children?: React.ReactNode; className?: string }
/** A dropdown whose trigger becomes the menu. */
export declare function MorphMenu(props: MorphMenuProps): React.ReactElement;

export interface ToastProps { open: boolean; children?: React.ReactNode; icon?: IconName; action?: { label: string; onClick: () => void }; duration?: number; onClose?: () => void; className?: string }
/** A short confirmation that rises into view and leaves faster than it came. */
export declare function Toast(props: ToastProps): React.ReactElement | null;

export interface LikeButtonProps { liked?: boolean; defaultLiked?: boolean; onChange?: (liked: boolean) => void; count?: number | string; size?: number; label?: string; className?: string }
/** A heart that fills with a pop. */
export declare function LikeButton(props: LikeButtonProps): React.ReactElement;

export interface LearnMoreProps extends React.AnchorHTMLAttributes<HTMLAnchorElement> { children?: React.ReactNode }
/** A text link whose chevron becomes an arrow on hover. */
export declare function LearnMore(props: LearnMoreProps): React.ReactElement;

export interface CheckboxProps { checked?: boolean; defaultChecked?: boolean; onChange?: (checked: boolean) => void; disabled?: boolean; name?: string; children?: React.ReactNode; className?: string }
/** A box that fills, then draws its mark. */
export declare function Checkbox(props: CheckboxProps): React.ReactElement;

export interface GradientProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'children'> { seed: string | number; variant?: 'mesh' | 'linear'; width?: number | string; height?: number | string; radius?: number | string; circle?: boolean; label?: string; children?: React.ReactNode }
/** A soft gradient generated from a seed: same seed, same gradient. */
export declare const Gradient: {
  (props: GradientProps): React.ReactElement;
  /** The gradient as a CSS background-image value. */
  css(seed: string | number, variant?: 'mesh' | 'linear'): string;
  /** The four hex colours the seed produces. */
  colors(seed: string | number): string[];
};

export interface ComponentPreviewFile { name: string; code: string }
export interface ComponentPreviewProps { children?: React.ReactNode; files?: ComponentPreviewFile[]; value?: string; defaultValue?: string; onChange?: (tab: string) => void; label?: string; previewLabel?: string; minHeight?: number | string; maxHeight?: number | string; plain?: boolean; className?: string; style?: React.CSSProperties }
/** A live example and its code files behind tabs. */
export declare function ComponentPreview(props: ComponentPreviewProps): React.ReactElement;

export interface AppExampleFile { path: string; code: string }
export interface AppExampleProps { children?: React.ReactNode; files?: AppExampleFile[]; defaultFile?: string; value?: 'app' | 'source'; defaultValue?: 'app' | 'source'; onChange?: (tab: string) => void; title?: React.ReactNode; height?: number; label?: string; appLabel?: string; sourceLabel?: string; plain?: boolean; className?: string; style?: React.CSSProperties }
/** A running app and its source: an App tab and a Source tab with a file tree. */
export declare function AppExample(props: AppExampleProps): React.ReactElement;

/** A small type badge for a file name, from its extension. */
export declare function FileIcon(props: { name: string }): React.ReactElement;

export interface ShowcaseExample { file?: string; code?: string; preview?: React.ReactNode }
export interface ShowcaseItem { value: string; label: React.ReactNode; examples: ShowcaseExample[] }
export interface ShowcaseProps { items: ShowcaseItem[]; value?: string; defaultValue?: string; onChange?: (value: string) => void; defaultView?: 'preview' | 'code'; height?: number; label?: string; plain?: boolean; className?: string; style?: React.CSSProperties }
/** A window of examples behind category tabs, each with Code and Preview. */
export declare function Showcase(props: ShowcaseProps): React.ReactElement;

export interface AskAIProps { label?: string; title?: string; greeting?: React.ReactNode; suggestions?: string[]; children?: React.ReactNode; onSubmit?: (text: string) => void; busy?: boolean; onStop?: () => void; placeholder?: string; open?: boolean; defaultOpen?: boolean; onOpenChange?: (open: boolean) => void; position?: 'fixed' | 'absolute'; className?: string; style?: React.CSSProperties }
/** A corner button that opens an assistant in a floating panel. In production: assistant-ui's AssistantModal. */
export declare function AskAI(props: AskAIProps): React.ReactElement;

export interface AppIconProps { name?: string; icon?: IconName; src?: string; seed?: string | number; size?: number; className?: string; style?: React.CSSProperties }
/** An app's icon: its own picture, or a gradient from its name with a glyph. */
export declare function AppIcon(props: AppIconProps): React.ReactElement;
export interface AppGridApp { name: string; icon?: IconName; src?: string; seed?: string | number; description?: React.ReactNode; onOpen?: (app: AppGridApp) => void }
export interface AppGridProps { apps: AppGridApp[]; title?: React.ReactNode; onOpen?: (app: AppGridApp) => void; view?: 'grid' | 'list'; defaultView?: 'grid' | 'list'; onViewChange?: (view: string) => void; iconSize?: number; search?: boolean; openOn?: 'click' | 'doubleClick'; actions?: React.ReactNode; empty?: React.ReactNode; className?: string; style?: React.CSSProperties }
/** The apps on a home screen: icons or a list, with search. */
export declare function AppGrid(props: AppGridProps): React.ReactElement;

export interface NavBarItem { label: React.ReactNode; description?: React.ReactNode; href?: string; current?: boolean; onClick?: (event: React.MouseEvent) => void }
export interface NavBarLink extends NavBarItem { /** Opens a glass panel (hover, click or ArrowDown); an accordion in the compact sheet. */ items?: NavBarItem[] }
export interface NavBarProps { brand?: React.ReactNode; brandHref?: string; links?: NavBarLink[]; actions?: React.ReactNode; /** Shown full width at the foot of the compact sheet; defaults to `actions`. */ sheetActions?: React.ReactNode; /** Adds a search icon button before the actions that opens a SearchDialog; ⌘K / Ctrl+K opens it too unless shortcut is false. */ search?: Omit<SearchDialogProps, 'open' | 'onClose'> & { shortcut?: boolean }; label?: string; sticky?: boolean; /** Width of the bar below which it turns compact. Default 768. */ breakpoint?: number;
  /** A floating glass pill pinned 8px from the top once the bar scrolls out of view: the page's name, a menu of its sections, and one action. */ pill?: { title?: React.ReactNode; icon?: IconName; sections?: { label: React.ReactNode; href?: string; current?: boolean; onClick?: (event: React.MouseEvent) => void }[]; action?: React.ReactNode }; className?: string }
/** The bar across the top of a page outside the app. */
export declare function NavBar(props: NavBarProps): React.ReactElement;

export interface HeroProps { title: React.ReactNode; description?: React.ReactNode; eyebrow?: React.ReactNode; actions?: React.ReactNode; children?: React.ReactNode; align?: 'center' | 'start'; size?: 'lg' | 'md'; reveal?: boolean; headingLevel?: 'h1' | 'h2' | 'h3'; className?: string; style?: React.CSSProperties }
/** The opening of a page: eyebrow, headline, supporting line, actions. */
export declare function Hero(props: HeroProps): React.ReactElement;

export interface FooterColumn { title: React.ReactNode; links: { label: React.ReactNode; href?: string; onClick?: (event: React.MouseEvent) => void }[] }
export interface CookieCategory { id: string; label: React.ReactNode; description?: React.ReactNode; /** Always on, shown checked and disabled. */ required?: boolean; defaultChecked?: boolean }
export interface CookieDialogProps { open: boolean; onClose: () => void; categories?: CookieCategory[]; value?: Record<string, boolean>; onChange?: (value: Record<string, boolean>) => void; title?: React.ReactNode; description?: React.ReactNode; learnMoreHref?: string; doneLabel?: React.ReactNode }
/** Cookie preferences over scrim: a Checkbox per category, Done saves, Escape or a click outside closes without saving. */
export declare function CookieDialog(props: CookieDialogProps): React.ReactElement | null;
export interface LanguageOption { code: string; label: string; region?: string; /** The language's English name, also matched by search. */ english?: string }
export interface LanguagePickerProps { options: LanguageOption[]; value?: string; onChange?: (code: string) => void; autoDetected?: boolean; label?: string; searchPlaceholder?: string }
/** The footer's language button and its searchable list. */
export declare function LanguagePicker(props: LanguagePickerProps): React.ReactElement;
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
      Icon: typeof Icon; Button: typeof Button; IconButton: typeof IconButton; SegmentedControl: typeof SegmentedControl; Tabs: typeof Tabs; TabStrip: typeof TabStrip;
      NavItem: typeof NavItem; SidebarSection: typeof SidebarSection; ThreadItem: typeof ThreadItem; AppShell: typeof AppShell;
      Composer: typeof Composer; SearchField: typeof SearchField; ResultList: typeof ResultList; Kbd: typeof Kbd;
      Menu: typeof Menu; MenuItem: typeof MenuItem; MenuSeparator: typeof MenuSeparator; MenuLabel: typeof MenuLabel;
      CommandPalette: typeof CommandPalette; Tooltip: typeof Tooltip; Message: typeof Message; Timestamp: typeof Timestamp; Code: typeof Code; CodeBlock: typeof CodeBlock; highlight: typeof highlight; LoginForm: typeof LoginForm; SearchDialog: typeof SearchDialog; CookieDialog: typeof CookieDialog; LanguagePicker: typeof LanguagePicker;
      ActivityLog: typeof ActivityLog; ActivityStep: typeof ActivityStep; SuggestionRow: typeof SuggestionRow; Tile: typeof Tile; FileCard: typeof FileCard;
      ListRow: typeof ListRow; PlaceCard: typeof PlaceCard; RatingPin: typeof RatingPin; Timeline: typeof Timeline; ProfileCard: typeof ProfileCard;
      Field: typeof Field; Avatar: typeof Avatar; StatusDot: typeof StatusDot; Spinner: typeof Spinner;
      NumberPop: typeof NumberPop; TextSwap: typeof TextSwap; IconSwap: typeof IconSwap; GooeyPlus: typeof GooeyPlus; AvatarGroup: typeof AvatarGroup; CardStack: typeof CardStack;
      TextField: typeof TextField; Skeleton: typeof Skeleton; SkeletonReveal: typeof SkeletonReveal; TextReveal: typeof TextReveal; ShimmerText: typeof ShimmerText; OrganicShimmer: typeof OrganicShimmer;
      MorphMenu: typeof MorphMenu; Toast: typeof Toast; LikeButton: typeof LikeButton; LearnMore: typeof LearnMore; Checkbox: typeof Checkbox;
      Gradient: typeof Gradient; ComponentPreview: typeof ComponentPreview; AppExample: typeof AppExample; Showcase: typeof Showcase; AskAI: typeof AskAI; AppIcon: typeof AppIcon; AppGrid: typeof AppGrid; FileIcon: typeof FileIcon; NavBar: typeof NavBar; Hero: typeof Hero; Footer: typeof Footer;
    };
  }
}
