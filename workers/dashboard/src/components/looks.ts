// Looks the shell's components share: utility lists more than one file uses. A look only one component uses stays
// beside it. This module imports nothing, so sharing a look never ties one component to another's imports (the
// explore page's build must not reach the shell's pages through a skeleton).

/**
 * Settings' own colours: two grays, a dialog (its --bg) and the card on it, lighter than the shell's other
 * raised surfaces in the dark. So their quiet text and red are lighter there too, for 4.5:1 on the lightest ground each
 * stands on: --muted and --danger on the card, --find-ink-2 on a picked row, --find-ink-3 on the dialog and the card.
 */
export const findTokens = "[--find-edge:light-dark(#ebebeb,#ffffff14)] [--find-tile:light-dark(#0000000b,#ffffff12)] [--find-tile-2:light-dark(#00000014,#ffffff1c)] [--find-card:light-dark(#f3f3f3,#353536)] [--find-card-edge:light-dark(#0000000c,#ffffff0f)] [--find-icon:#8f8f8f] [--find-ink-2:light-dark(#5c5c5c,#b0b0b0)] [--find-ink-3:light-dark(#686868,#9e9e9e)] [--muted:light-dark(#686868,#a3a3a3)] [--danger:light-dark(#701315,#ff7277)]";

export const errorLine = "error text-danger mt-3 mx-0 mb-0 [.home-invited_&]:basis-full [.home-invited_&]:mt-0 [.home-invited_&]:mx-3 [.home-invited_&]:mb-2 [.home-invited_&]:text-ui";

export const switchToggle = "switch appearance-none flex-none relative w-8 h-5 m-0 rounded-full bg-overlay cursor-pointer [transition:background-color_250ms_cubic-bezier(0.22,1,0.36,1)] after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:w-4 after:h-4 after:rounded-[50%] after:bg-background after:shadow-thumb after:[transition:transform_250ms_cubic-bezier(0.22,1,0.36,1)] checked:bg-solid checked:[&::after]:[transform:translateX(12px)] focus-visible:[outline:2px_solid_var(--fg)] focus-visible:outline-offset-2";

export const settingsSaved = "settings-saved [.settings-dialog_&_input]:border-(color:--dialog-line) [.settings-dialog_&_input]:bg-kit-surface flex items-center gap-2 min-w-0 [&_button]:flex-none [&_button]:whitespace-nowrap [&_input]:h-8 [&_input]:py-0 [&_input]:px-3 [&_input]:border [&_input]:border-border [&_input]:rounded-md [&_input]:bg-background [&_input]:text-foreground [&_input]:[font-family:inherit] [&_input]:text-[length:inherit] [&_input]:[font-weight:inherit] [&_input]:[font-style:inherit] [&_input]:leading-[inherit] [&_input]:min-w-0 [&_input]:w-[min(260px,50vw)]";

export const settingsDialog = "shell-settings [&_h1]:mt-0 [&_h1]:mx-0 [&_h1]:mb-6 [&_h1]:text-[length:22px] [&_section]:mt-0 [&_section]:mx-0 [&_section]:mb-8 [&_section]:pt-4 [&_section]:border-t [&_section]:border-t-border [&_h2]:mt-0 [&_h2]:mx-0 [&_h2]:mb-2 [&_h2]:text-[length:15px] [&_h3]:mt-4 [&_h3]:mx-0 [&_h3]:mb-1.5 [&_h3]:text-ui";

export const settingsAside = "settings-hint [.settings-head>&]:col-span-full [.shell-settings_.settings-head_&]:max-w-[64ch] [.shell-settings_.settings-head_&]:mt-0.5 [.shell-settings_.settings-head_&]:mx-0 [.shell-settings_.settings-head_&]:mb-0 [.shell-settings_.settings-head_&]:text-pretty [.settings-pane_.shell-settings-row+&]:-mt-2 [.settings-pane_.shell-settings-row+&]:mx-0 [.settings-pane_.shell-settings-row+&]:mb-3 [.settings-pane_.settings-key_&]:-mt-2 [.settings-pane_.settings-key_&]:mx-0 [.settings-pane_.settings-key_&]:mb-3 [.settings-pane_.shell-settings-row>&]:block [.settings-pane_.shell-settings-row>span>&]:mt-0.5 [.settings-pane_.shell-settings-row>span>&]:mx-0 [.settings-pane_.shell-settings-row>span>&]:mb-0 [.settings-pane_section_section>h3+&]:mt-0.5 [.settings-pane_section_section>h3+&]:mx-0 [.settings-pane_section_section>h3+&]:mb-3 mt-1 mx-0 mb-3 text-muted-foreground text-body leading-body [.settings-key_&]:mt-0.5 [.grant-list_&]:m-0 [.accounts-empty_&]:mt-1 [.accounts-empty_&]:mx-0 [.accounts-empty_&]:mb-0 [.about_&]:text-muted-foreground [.about_&]:text-[length:inherit] [.about_&]:leading-[inherit]";

export const settingsLead = "settings-hint [.settings-head>&]:col-span-full [.shell-settings_&]:max-w-[64ch] [.shell-settings_.settings-head_&]:mt-0.5 [.shell-settings_.settings-head_&]:mx-0 [.shell-settings_.settings-head_&]:mb-0 [.shell-settings_&]:text-pretty [.settings-pane_&]:max-w-[64ch] [.settings-pane_&]:text-pretty [.settings-pane_.shell-settings-row+&]:-mt-2 [.settings-pane_.shell-settings-row+&]:mx-0 [.settings-pane_.shell-settings-row+&]:mb-3 [.settings-pane_.settings-key_&]:-mt-2 [.settings-pane_.settings-key_&]:mx-0 [.settings-pane_.settings-key_&]:mb-3 [.settings-pane_.shell-settings-row>span>&]:block [.settings-pane_.shell-settings-row>span>&]:mt-0.5 [.settings-pane_.shell-settings-row>span>&]:mx-0 [.settings-pane_.shell-settings-row>span>&]:mb-0 [.settings-pane_section_section>h3+&]:mt-0.5 [.settings-pane_section_section>h3+&]:mx-0 [.settings-pane_section_section>h3+&]:mb-3 mt-1 mx-0 mb-3 text-muted-foreground text-body leading-body [.settings-key_&]:mt-0.5 [.grant-list_&]:m-0 [.accounts-empty_&]:mt-1 [.accounts-empty_&]:mx-0 [.accounts-empty_&]:mb-0 [.about_&]:text-muted-foreground [.about_&]:text-[length:inherit] [.about_&]:leading-[inherit]";

export const settingsHint = "settings-hint [.settings-head>&]:col-span-full [.shell-settings_.settings-head_&]:max-w-[64ch] [.shell-settings_.settings-head_&]:mt-0.5 [.shell-settings_.settings-head_&]:mx-0 [.shell-settings_.settings-head_&]:mb-0 [.shell-settings_.settings-head_&]:text-pretty [.settings-pane_&]:max-w-[64ch] [.settings-pane_&]:text-pretty [.settings-pane_.shell-settings-row+&]:-mt-2 [.settings-pane_.shell-settings-row+&]:mx-0 [.settings-pane_.shell-settings-row+&]:mb-3 [.settings-pane_.settings-key_&]:-mt-2 [.settings-pane_.settings-key_&]:mx-0 [.settings-pane_.settings-key_&]:mb-3 [.settings-pane_.shell-settings-row>span>&]:block [.settings-pane_.shell-settings-row>span>&]:mt-0.5 [.settings-pane_.shell-settings-row>span>&]:mx-0 [.settings-pane_.shell-settings-row>span>&]:mb-0 [.settings-pane_section_section>h3+&]:mt-0.5 [.settings-pane_section_section>h3+&]:mx-0 [.settings-pane_section_section>h3+&]:mb-3 mt-1 mx-0 mb-3 text-muted-foreground text-body leading-body [.settings-key_&]:mt-0.5 [.grant-list_&]:m-0 [.accounts-empty_&]:mt-1 [.accounts-empty_&]:mx-0 [.accounts-empty_&]:mb-0 [.about_&]:text-muted-foreground [.about_&]:text-[length:inherit] [.about_&]:leading-[inherit]";

export const settingsHead = "settings-head grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 items-center mt-0 mx-0 mb-5 [&>h2]:col-[1] [&>:not(h2,_.settings-hint)]:col-[2] [&>:not(h2,_.settings-hint)]:row-[1] [.shell-settings_&_h2]:m-0 [.shell-settings_&_h2]:text-[length:15px] [.shell-settings_&_h2]:font-medium [.shell-settings_&_h2]:leading-[20px]";

export const noticeLine = "notice-line mt-4 mx-0 mb-0 text-muted-foreground [.connection-key_&]:m-0";

/** A few choices in a row on one pill (the account menu's theme, Customize's): its ground, and the fill and edge of the picked one, which each draws in its own way. */
export const choicePill = "flex gap-0.5 p-0.5 rounded-full bg-muted [--choice-fill:var(--popover)] [--choice-edge:0_0_0_1px_var(--line),0_1px_2px_rgb(0_0_0_/_0.06)]";

/** A button of words in a header bar (Create, a guest's Sign in): an icon and its words; a phone's has the icon alone. A link drawn so has no underline. */
export const barButton = "bar-button flex items-center gap-1.5 h-7 py-0 pr-3 pl-2 border-none rounded-full bg-transparent text-foreground no-underline [font-family:inherit] [font-weight:inherit] [font-style:inherit] leading-[inherit] text-ui [transition:background-color_80ms_ease-out] [&_svg]:flex-none [&_svg]:text-(color:--bar-icon) [&:is(:hover,_[aria-expanded='true'])]:bg-(color:--bar-hover) [&&.bar-button]:active:bg-(color:--bar-press) focus-visible:outline-none focus-visible:[box-shadow:0_0_0_2px_var(--muted)] max-desk:justify-center max-desk:w-7 max-desk:p-0";

/** The kit's hover preview (alto-ui/hover-preview) as the shell's small panels are. */
export const previewPanel = "w-max max-w-[min(300px,calc(100vw_-_32px))] max-h-[40dvh] wrap-anywhere rounded-lg bg-popover shadow-menu ring-0 text-foreground text-[length:var(--text-ui)] leading-(--leading-ui) motion-reduce:[--tw-animation-duration:0s] [&_strong]:font-book";

export const barWords = "bar-words overflow-hidden text-ellipsis whitespace-nowrap max-desk:hidden";

/**
 * A bar's surface: the app kit's pill (.pill, as Decks' bar has them), drawn with the kit's
 * own tokens (--kit-*). Solid, under one soft shadow whose first ring is its edge: no
 * border, no glass. Its icons are 16px in the kit's icon ink.
 */
const bar = "float-bar flex-none h-8 flex items-center rounded-full bg-(color:--bar-surface) [box-shadow:var(--bar-shadow)]";

/**
 * A bar whose controls stand in it (a phone's Home and tabs, the video's): 28px, 2px in, 2px apart. Under the pointer a
 * control takes the kit's hover ground, and its press ground when pressed.
 */
export const floatBar = `${bar} gap-0.5 py-0 px-0.5`;
/** On a bar, or around it, in an open panel: no surface or edge of its own, as in the header. */
export const barInPanel = "[--bar-surface:transparent] [--bar-shadow:none]";

/** One of the header's (.header): what it holds fills it, so under the pointer the bar itself lights up, and never a pill in it. 32px; on a phone 36, for a finger. */
export const headerBar = `${bar} [&&>:is(button,a)]:h-8 [&&>:is(button,a):first-of-type]:rounded-l-full [&&>:is(button,a):not(:first-of-type)]:rounded-l-none [&&>:is(button,a):last-of-type]:rounded-r-full [&&>:is(button,a):not(:last-of-type)]:rounded-r-none [&&>:is(.icon-button,.header-avatar)]:w-8 max-desk:h-9 max-desk:[&&>:is(button,a)]:h-9 max-desk:[&&>:is(.icon-button,.header-avatar)]:w-9 max-desk:[&&>.bar-button]:w-9 desk:[&&>.bar-button]:pl-2.5 desk:[&&>.bar-button]:pr-3.5 desk:[&&>.home-tab]:pl-1.5 desk:[&&>.home-tab]:pr-3`;

/** What one of those bars holds, flat in a panel (the sidebar's foot, its sheet's head): no surface or edge, its icons as quiet as the panel's rows until the pointer is on one. */
export const flatBar = "float-bar flex-none flex items-center gap-0.5 [--bar-icon:var(--kit-ink-2)] [&_button:hover]:[--bar-icon:var(--kit-ink)]";

/** A bar's button with the focus has the hover's ground, and no ring, as the kit's have. */
export const barFocus = "[&&]:focus-visible:outline-none [&:focus-visible:not([aria-pressed='true'])]:bg-kit-hover";

/** The band a drag over the ground draws (alto-ui/marquee): on Home and an app's start page. */
export const marqueeBand = "marquee fixed z-5 rounded-[6px] bg-[color-mix(in_srgb,var(--kit-blue)_12%,transparent)] [box-shadow:inset_0_0_0_1px_color-mix(in_srgb,var(--kit-blue)_55%,transparent)] pointer-events-none";

/** Alone on the page, where there is nothing to list yet, as the kit has it (.alone): a quiet line in the middle, and under it the one button that makes the first. */
export const alone = "alone grid place-content-center justify-items-center gap-3 min-h-60 p-6 text-kit-ink-2 text-center [&>p]:m-0";

export const newAppProblem = "new-app-problem mt-0 mx-0 mb-2 text-danger";

export const newAppHead = "new-app-head flex items-center gap-2 m-0 text-[length:14px] [font-weight:inherit] leading-[20px] h-18 [&.new-app-head]:-ml-1 pb-4 [&.new-app-head]:[&_h2]:m-0 [&_h2]:[font-family:inherit] [&_h2]:text-[length:inherit] [&_h2]:[font-weight:inherit] [&_h2]:[font-style:inherit] [&_h2]:leading-[inherit] [&_svg]:w-4 [&_svg]:h-4";

export const homeGridCells = "home-grid [--icon:64px] grid-cols-[repeat(auto-fill,minmax(calc(var(--icon)_+_40px),1fr))] [grid-auto-rows:calc(var(--icon)_+_62px)] gap-1 w-full max-w-180 mx-auto [.home-grid>&]:contents [&&.home-grid]:empty:hidden [&>li[data-widget]]:col-[span_2] [&>li[data-widget]]:row-[span_2] [&&.home-grid]:[&>li[data-widget='medium']]:col-[span_4] [&&.home-grid.home-grid]:[&>li[data-widget='large']]:col-[span_4] [&&.home-grid]:[&>li[data-widget='large']]:row-[span_4] max-sm:[--icon:60px] max-sm:grid-cols-4";

/** A widget's card, on Home. */
export const widgetCard = "widget-card overflow-hidden rounded-widget bg-popover grid min-h-0 outline outline-tile-edge text-left [&>.skeleton]:block";

export const appGrid = "app-grid [&>li:is([data-id='files'],_[data-id='store'],_[data-id='developer'],_[data-id='settings'])_.icon-tile:not(.monogram)]:rounded-none [&>li:is([data-id='files'],_[data-id='store'],_[data-id='developer'],_[data-id='settings'])_.icon-tile_img]:object-contain list-none m-0 p-0 grid [&>li.is-dragging]:opacity-35 [&>li.is-lifted_.icon-tile]:[transform:scale(1.08)] max-sm:gap-[24px_4px]";

export const iconTile = "icon-tile w-[var(--icon,72px)] h-[var(--icon,72px)] shrink-0 grid place-items-center overflow-hidden rounded-[22%] relative [&_img]:w-full [&_img]:h-full [&_img]:object-cover";

/** Home, Apps and New Tab put the picture first. A long press or a drag takes over its lift. */
export const iconLift = [
  "motion-safe:[:is(&>:first-child,&.app-widget_.icon-tile)]:[transition:transform_160ms_var(--kit-ease),filter_120ms_var(--kit-ease),box-shadow_120ms_var(--kit-ease)]",
  "hover:[:is(&>:first-child,&.app-widget_.icon-tile)]:[filter:brightness(1.04)] focus-visible:[:is(&>:first-child,&.app-widget_.icon-tile)]:[box-shadow:0_0_0_2px_var(--bg),0_0_0_4px_var(--muted)]",
  "motion-safe:can-hover:[ul:not(.reordering)>li:not(.is-lifted,.is-dragging)>&:hover:not(:active,.app-widget)>:first-child]:[transform:translateY(-2px)]",
  "motion-safe:[ul:not(.reordering)>li:not(.is-lifted,.is-dragging)>&:active]:[:is(&>:first-child,&.app-widget_.icon-tile)]:[transform:scale(0.96)]",
  "motion-safe:[transition:background-color_140ms_var(--kit-ease),box-shadow_140ms_var(--kit-ease)] focus-visible:bg-kit-hover",
  "can-hover:[ul:not(.reordering)>li:not(.is-selected,.is-lifted,.is-dragging)>&:hover:not(:active)]:bg-(color:--kit-glass) can-hover:[ul:not(.reordering)>li:not(.is-selected,.is-lifted,.is-dragging)>&:hover:not(:active)]:[box-shadow:inset_0_1px_light-dark(#fff,#ffffff26),inset_0_0_0_1px_var(--tile-edge)]",
].join(" ");

export const sheetLook = "sheet [--dialog-width:420px] [&>form:not(.dialog-actions)]:mt-5";

/** Home's grid of apps: as many cells across as fit, an icon over its name in each; a widget spans more. */
export const homeGrid = "home-grid [&.home-grid]:[--icon:64px] [&.home-grid]:grid-cols-[repeat(auto-fill,minmax(calc(var(--icon)_+_40px),1fr))] [grid-auto-rows:calc(var(--icon)_+_62px)] [&.home-grid]:gap-1 w-full max-w-180 [&.home-grid]:mx-auto [.home-grid>&]:contents [&&.home-grid]:empty:hidden [&>li[data-widget]]:col-[span_2] [&>li[data-widget]]:row-[span_2] [&&.home-grid]:[&>li[data-widget='medium']]:col-[span_4] [&&.home-grid.home-grid]:[&>li[data-widget='large']]:col-[span_4] [&&.home-grid]:[&>li[data-widget='large']]:row-[span_4] [&.home-grid.home-grid]:max-sm:[--icon:60px] [&.home-grid.home-grid]:max-sm:grid-cols-4";

export const pageSkeletonLines = "page-skeleton-lines flex-1 min-w-0 flex flex-col gap-2";

export const pageSkeletonRow = "page-skeleton-row flex items-center gap-3 mt-2";

export const panelHandle = "panel-handle relative z-2 flex-none flex items-center justify-center w-px bg-border outline-none after:content-[''] after:absolute after:inset-y-0 after:-inset-x-1 [&.panel-handle]:before:content-[''] before:flex-none before:w-1 before:h-6 before:rounded-sm before:bg-border before:opacity-0 before:[transition:opacity_100ms_ease-in-out] [&:is([data-separator='hover'],_[data-separator='active'],_[data-separator='focus'],_:focus-visible)::before]:opacity-100 aria-[orientation=horizontal]:w-full aria-[orientation=horizontal]:h-px aria-[orientation=horizontal]:[&::after]:-inset-y-1 aria-[orientation=horizontal]:[&::after]:inset-x-0 aria-[orientation=horizontal]:[&::before]:w-6 aria-[orientation=horizontal]:[&::before]:h-1";

export const appInfoMore = "app-info-more [.app-info_&]:absolute [.app-info_&]:top-1.5 [.app-info_&]:right-1.5 [.app-info_&]:grid [.app-info_&]:place-items-center [.app-info_&]:w-7 [.app-info_&]:h-7 [.app-info_&]:rounded-[50%] [.app-info_&]:text-muted-foreground [.app-info_&]:[transition:background-color_80ms_ease-out] [.app-info_&:is(:hover,_:focus-visible,_[aria-expanded='true'])]:bg-(color:--start-tile-2) can-hover:[.app-info_.new-app-cards>li:not(:hover)>&:not(:focus-visible,_[aria-expanded='true'])]:opacity-0";

export const newAppCard = "new-app-card [--icon:72px] grid place-items-center aspect-[7/5] mb-3 border border-(color:--start-card-edge) rounded-[10px] [background:var(--start-card)_padding-box] [transition:background-color_80ms_ease-out] [.new-app-cards_button:is(:hover,_:active):not(:disabled)>&]:bg-(color:--start-tile-2) [.new-app-cards_button[aria-busy]>&]:bg-(color:--start-tile-2) [&.new-app-card]:[.new-app-cards_button:focus-visible>&]:bg-(color:--start-tile-3) @max-[430px]:[--icon:56px] [.app-info_&]:[--icon:56px] [.app-info_&]:mb-2.5";

export const newAppCards = "new-app-cards grid grid-cols-[repeat(3,1fr)] gap-[24px_16px] m-0 pt-3 px-0 pb-0 list-none [&_button]:w-full [&_button]:text-inherit [&_button]:leading-[20px] [&_button]:text-center [&_button:disabled:not([aria-busy])]:opacity-50 [&.new-app-cards]:@max-[640px]:grid-cols-[repeat(2,1fr)] @max-[640px]:gap-[20px_12px] [&.new-app-cards]:[.app-info_&]:grid-cols-[repeat(4,1fr)] [.app-info_&]:gap-[20px_12px] [.app-info_&]:pt-3.5 [&.new-app-cards.new-app-cards]:@max-[640px]:[.app-info_&]:grid-cols-[repeat(3,1fr)] [&&.new-app-cards.new-app-cards.new-app-cards]:@max-[430px]:[.app-info_&]:grid-cols-[repeat(2,1fr)] [.app-info_&>li]:relative";

export const newAppClose = "new-app-close [.new-app_&]:sticky z-2 top-3.5 float-right [.new-app_&]:w-8 [.new-app_&]:h-8 mt-3.5 -mr-0.5 -mb-10.5 ml-0 [.new-app_&]:rounded-[50%] [.new-app_&]:text-(color:--start-close) [.new-app_&:is(:hover,_:focus-visible)]:bg-(color:--start-tile) [&&.new-app-close]:[.new-app_&:active]:bg-(color:--start-tile-3)";

/** The buttons in it without the shell's own look of one. */
export const plainButtons = "[&_button]:h-auto [&_button]:p-0 [&_button]:border-0 [&_button]:rounded-none [&_button]:[background:none] [&_button]:text-inherit [&_button]:[font-family:inherit] [&_button]:text-[length:inherit] [&_button]:[font-weight:inherit] [&_button]:[font-style:inherit] [&_button]:leading-[inherit]";
export const newAppScroll = `new-app-scroll ${plainButtons} h-full pt-0 px-4 pb-6 [overflow:hidden_auto] [overscroll-behavior:contain] [scroll-padding:64px_0_24px] [scrollbar-color:var(--start-tile-2)_transparent] [scrollbar-width:thin] [container-type:inline-size] max-xs:pb-[calc(24px_+_env(safe-area-inset-bottom))]`;

export const appInfo = "app-info [&_small]:block [&_small]:text-muted-foreground [&_small]:text-[length:12.5px] [&_small]:leading-[17px] [&_button.ghost]:flex-none [&_button.ghost]:min-h-7 [&_button.ghost]:py-1 [&_button.ghost]:px-3 [&_button.ghost]:rounded-[999px] [&_button.ghost]:bg-(color:--start-tile) [&_button.ghost]:text-ink [&_button.ghost]:text-[length:13px] [&_button.ghost]:leading-[18px] [&_button.ghost]:whitespace-nowrap [&_button.ghost]:[transition:background-color_80ms_ease-out] [&_button.ghost:is(:hover,_:focus-visible):not(:disabled)]:bg-(color:--start-tile-2) [&_button.ghost:disabled]:text-ink-subtle";

export const newApp = "new-app [--start-ground:#e9e7e8] [--start-edge:#ebebeb] [--start-tile:#0000000b] [--start-tile-2:#00000014] [--start-tile-3:#0000001f] [--start-card:#f3f3f3] [--start-card-edge:#0000000c] [--start-close:#7f7d7e] [&.dialog]:w-[min(800px,100vw_-_32px)] h-[min(560px,var(--vv-height,100dvh)_-_32px)] [&.dialog]:max-h-none m-auto [&.dialog]:p-0 overflow-hidden [&.dialog]:bg-(color:--start-ground) [&.dialog]:[box-shadow:inset_0_0_0_1px_var(--start-edge),0_0_0_0.5px_#0000001a,0_4px_4px_#0000000a,0_8px_12px_#00000003] dark:[&.dialog]:[--start-ground:#2b2b2c] dark:[&.dialog]:[--start-edge:#ffffff14] dark:[&.dialog]:[--start-tile:#ffffff12] dark:[&.dialog]:[--start-tile-2:#ffffff1c] dark:[&.dialog]:[--start-tile-3:#ffffff29] dark:[&.dialog]:[--start-card:#353536] dark:[&.dialog]:[--start-card-edge:#ffffff0f] dark:[&.dialog]:[--start-close:#9c9c9c] [&.dialog::backdrop]:bg-[#0000004d] max-xs:top-auto max-xs:right-0 max-xs:bottom-0 max-xs:left-0 [&.new-app.new-app]:max-xs:w-full max-xs:h-[calc(var(--vv-height,100dvh)_-_44px)] max-xs:m-0 max-xs:rounded-[20px_20px_0_0] max-xs:open:[animation:new-app-sheet-in_320ms_cubic-bezier(0.22,1,0.36,1)_backwards]";

export const monogramTile = "monogram bg-[oklch(0.62_0.11_var(--hue))] text-white text-[length:calc(var(--icon,72px)_*_0.42)] font-book tracking-[-0.02em]";

export const appFieldError = "app-field-error [.create-app-name+&]:ml-15 mt-1.5 mx-3.5 mb-0 text-ui leading-ui text-danger [animation:field-error-in_150ms_ease-out] motion-reduce:[animation:none]!";

export const panelTitle = "panel-title min-w-0 py-0 px-1 font-book overflow-hidden text-ellipsis whitespace-nowrap";

/** The tabs' hover surface sits under their labels and controls, clear of their hit targets. */
export const tabGlass = [
  "relative before:absolute before:inset-0 before:-z-1 before:pointer-events-none before:rounded-[inherit] before:bg-hover before:opacity-0 hover:before:opacity-55 active:before:opacity-90 [.reordering>&]:before:opacity-0",
  "before:[background-image:radial-gradient(ellipse_68px_26px_at_var(--light-x,50%)_0%,light-dark(#ffffffed,#ffffff24),transparent)] before:[box-shadow:inset_0_1px_light-dark(#ffffffad,#ffffff21),inset_0_0_0_1px_var(--tile-edge)]",
  "motion-safe:before:[transition:transform_140ms_var(--kit-ease),opacity_100ms_var(--kit-ease)] motion-safe:before:[transform:scale(0.94,0.86)] motion-safe:hover:before:transform-none motion-safe:active:before:[transform:scale(0.97,0.94)]",
].join(" ");

/** What the parts of a dev app are drawn in: Dev's page, and the draft beside Chat. */
export const devLook = "dev text-ui leading-ui [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:h-auto [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:p-0 [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:[border:none] [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:[background:none] [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:text-inherit [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:[font-family:inherit] [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:text-[length:inherit] [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:[font-weight:inherit] [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:[font-style:inherit] [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:leading-[inherit] [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:text-left [&_:is(.dev-card,_.dev-file)>.icon-button]:absolute [&_:is(.dev-card,_.dev-file)>.icon-button]:top-1/2 [&_:is(.dev-card,_.dev-file)>.icon-button]:right-[3px] [&_:is(.dev-card,_.dev-file)>.icon-button]:[transform:translateY(-50%)] [&_:is(.dev-card,_.dev-file)>.icon-button]:opacity-0 [&_:is(.dev-card,_.dev-file):is(:hover,_:focus-within)>.icon-button]:opacity-100 [&&_:is(.dev-card,_.dev-file)>.icon-button[aria-expanded='true']]:opacity-100 no-hover:[&_:is(.dev-card,_.dev-file)>.icon-button]:opacity-100 [&_.panel-header-title>.icon-tile]:[--icon:20px] [&_.panel-header-title>.icon-tile]:my-0 [&_.panel-header-title>.icon-tile]:mx-1 [&_.panel-header-title>.icon-tile]:rounded-sm [.about-code>&]:h-full [.about-code>&>*]:flex-1 [.about-code>&>*]:min-w-0";

export const devCount = "dev-count [:is(.dev-head_h2,_.dev-group_h3)>&]:ml-1.5 [:is(.dev-head_h2,_.dev-group_h3)>&]:font-normal [:is(.dev-head_h2,_.dev-group_h3)>&]:tracking-[0] text-muted-foreground text-ui tabular-nums";

export const appMessage = "app-message absolute inset-0 z-1 flex flex-col items-center justify-center gap-3 py-6 px-4 text-center text-muted-foreground text-ui bg-background [&_h2]:m-0 [&_h2]:text-foreground [&_h2]:text-heading [&_p]:max-w-130 [&_p]:m-0 [&_p]:wrap-anywhere [&[role='alert']_p]:text-danger [&&_p[role='alert']]:text-danger [&_button.danger]:border-transparent [&_button.danger]:bg-danger-soft [&_button.danger]:text-danger";

export const pageWait = "page-wait flex-1 min-w-0";

export const activeLook = "active [&:is(.home-tab,_.app-tab)]:bg-selected [.app-host.active_&]:visible";

export const agentsHint = "agents-hint mt-1 mx-0 mb-2 text-muted-foreground text-ui";
export const agentsError = "agents-error text-danger text-ui";

export const agentsEmpty = "agents-empty mt-1 mx-0 mb-2 text-muted-foreground text-ui [.agents-tools_&]:mt-0 [.agents-tools_&]:mx-0 [.agents-tools_&]:mb-1";

/**
 * A tab's pane, hidden while it isn't in front. WebKit, which alone knows `-apple-system-body`, goes on drawing an app in a
 * hidden frame, and stops only once nothing of the frame is left inside the window and the `clip`s around it (`clip-path`
 * doesn't count). So there a pane behind is clipped to nothing, and its app stops as in a browser tab behind another: once it
 * has loaded, as its first paint is looked for on its animation frames (inject.ts). The page of another app in it (embeds.ts,
 * screens.ts) is clipped by itself: WebKit counts no `clip` from outside its box's transform. Moved out of the window they
 * would stop too, but hear that nothing of them is in view.
 */
export const appPane = [
  "app-pane absolute inset-0 flex flex-col bg-background invisible data-live:visible!",
  "supports-[font:-apple-system-body]:[&:not(.active,.behind,[data-live]):has(.app-frame.loaded)]:[clip:rect(0,0,0,0)]",
  "supports-[font:-apple-system-body]:[&:not(.active,.behind,[data-live])_.loaded>iframe]:absolute",
  "supports-[font:-apple-system-body]:[&:not(.active,.behind,[data-live])_.loaded>iframe]:[clip:rect(0,0,0,0)]",
].join(" ");

export const appLoading = "app-loading [&.app-message]:items-stretch [&.app-message]:justify-start [&.app-message]:p-0 [&.app-message]:text-start [&.app-message]:[background:linear-gradient(var(--bg),var(--bg))] [&>.page-skeleton]:opacity-0 [&>.page-skeleton]:[animation:app-loading-in_0.3s_ease_0.4s_forwards] [.app-stage_&]:absolute [.app-stage_&]:inset-0 [.app-stage_&]:grid [.app-stage_&]:place-items-center [.app-stage_&]:text-muted-foreground [.app-stage_&]:text-ui";

export const appStage = "app-stage relative flex-1 flex bg-background";

/** An app's frame: hidden through its boot and navigation, shown once loaded (the code adds loaded) or while its pane is open. */
export const appFrame = "app-frame [&.loaded]:visible [.app-host:not(.active)_&]:invisible! [.app-pane:not(.active)_&]:invisible! [.app-pane_&]:visible [.app-host_.app-pane.behind_&]:visible! [.app-host_.app-pane[data-live]_&.loaded]:visible! flex-1 w-full [border:none] bg-transparent [color-scheme:light_dark] invisible";

/** A page that opens a shared file, when it has something to say or ask: its lines together, in the middle. */
export const shareOpen = "share-open flex-1 min-w-0 flex flex-col items-center justify-center gap-3 p-4 text-center [&_h2]:m-0 [&_p]:m-0 [&_p]:max-w-130 [&_p]:text-pretty [&_p]:wrap-anywhere";

/** The header's glass, and the sidebar's: the wallpaper, or what is under it, shows through, blurred. `--glass`: how much of the page's ground is in it. */
export const glass = "bg-[color-mix(in_srgb,var(--bg)_var(--glass,62%),transparent)] [-webkit-backdrop-filter:blur(28px)_saturate(1.8)] [backdrop-filter:blur(28px)_saturate(1.8)]";

/**
 * A page that scrolls in the shell's .main is as high as what it holds. As a flex item it would be stretched to .main's
 * height, and a longer list runs out over its padding: the room at its end (--corner-room) would be lost.
 */
export const pageGrows = "self-start min-h-full";

/** Home's page, and Agents' panel for other computers: a column under the bar, its icons sized in Customize. */
export const homeLook = "home w-full relative pt-6 px-4 pb-[var(--corner-room)] flex flex-col desk:[&[data-size='small']_.home-grid]:[--icon:48px] [&.home]:desk:[&[data-size='large']_.home-grid]:[--icon:88px] [&[data-size='small']_.home-column]:[--row:28px] [&&.home]:[&[data-size='large']_.home-column]:[--row:48px]";

/** A name's field in a dialog: a pill, whose edge says when the name is refused. */
export const nameField = "app-field flex-1 min-w-0 flex items-center gap-2 h-9 py-0 px-3.5 border border-border rounded-full bg-background text-muted-foreground cursor-text [transition:border-color_150ms_ease-in-out,box-shadow_150ms_ease-in-out] focus-within:border-focus-line [&.app-field]:data-invalid:border-danger data-invalid:[box-shadow:inset_0_0_0_0.5px_var(--danger)] [&.shaking]:[animation:field-shake_400ms_ease-in-out] [&_svg]:flex-none [&_input]:flex-1 [&_input]:min-w-0 [&_input]:h-full [&_input]:p-0 [&_input]:[border:none] [&_input]:[outline:none] [&_input]:[background:none] [&_input]:text-foreground [&_input]:[font-family:inherit] [&_input]:[font-style:inherit] [&_input]:leading-[inherit] [&.app-field]:[&_input]:text-body [&_input]:font-normal [&_input::placeholder]:text-placeholder [&_input::placeholder]:font-normal motion-reduce:[&.shaking]:[animation:none]!";

/** Icons or emoji to pick from in a dialog, in rows. */
export const createAppGrid = "create-app-grid [&>button:focus-visible]:[outline:2px_solid_var(--ring)] [&>button:focus-visible]:outline-offset-2 grid grid-cols-[repeat(auto-fill,minmax(36px,1fr))] gap-0.5 max-h-37.5 overflow-y-auto [scrollbar-width:thin] [&>button]:grid [&>button]:place-items-center [&>button]:h-9 [&>button]:p-0 [&>button]:border-0 [&>button]:rounded-md [&>button]:[background:none] [&>button]:text-ink-secondary [&>button]:text-[length:20px] [&>button]:leading-none [&>button:hover]:bg-accent [&&>button[aria-pressed='true']]:bg-selected [&>button[aria-pressed='true']]:text-ink";

/** Where a notice about the app's frame stands: under where apps have their bars, at the top and the foot. */
export const frameNotice = "app-update absolute z-2 inset-x-0 top-14 w-max max-w-[calc(100%_-_24px)] mx-auto flex items-center gap-1 py-1 pr-1 pl-3.5 border border-border rounded-full bg-background text-foreground text-ui [box-shadow:0_4px_16px_rgb(0_0_0_/_0.1)] [&>span]:min-w-0 [&_button]:flex-none";
