// Looks the shell's components share: utility lists more than one file uses. A look only one component uses stays
// beside it. This module imports nothing, so sharing a look never ties one component to another's imports (the
// explore page's build must not reach the shell's pages through a skeleton).

export const errorLine = "error text-danger mt-3 mx-0 mb-0 [.home-invited_&]:basis-full [.home-invited_&]:mt-0 [.home-invited_&]:mx-3 [.home-invited_&]:mb-2 [.home-invited_&]:text-ui";

export const switchToggle = "switch appearance-none flex-none relative w-8 h-5 m-0 rounded-full bg-overlay cursor-pointer [transition:background-color_250ms_cubic-bezier(0.22,1,0.36,1)] after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:w-4 after:h-4 after:rounded-[50%] after:bg-background after:shadow-thumb after:[transition:transform_250ms_cubic-bezier(0.22,1,0.36,1)] checked:bg-solid checked:[&::after]:[transform:translateX(12px)] focus-visible:[outline:2px_solid_var(--fg)] focus-visible:outline-offset-2";

export const settingsSaved = "settings-saved [.settings-dialog_&_input]:border-(color:--dialog-line) [.settings-dialog_&_input]:bg-kit-surface flex items-center gap-2 min-w-0 [&_button]:flex-none [&_button]:whitespace-nowrap [&_input]:h-8 [&_input]:py-0 [&_input]:px-3 [&_input]:border [&_input]:border-border [&_input]:rounded-md [&_input]:bg-background [&_input]:text-foreground [&_input]:[font-family:inherit] [&_input]:text-[length:inherit] [&_input]:[font-weight:inherit] [&_input]:[font-style:inherit] [&_input]:leading-[inherit] [&_input]:min-w-0 [&_input]:w-[min(260px,50vw)]";

export const settingsDialog = "settings [&_h1]:mt-0 [&_h1]:mx-0 [&_h1]:mb-6 [&_h1]:text-[length:22px] [&_section]:mt-0 [&_section]:mx-0 [&_section]:mb-8 [&_section]:pt-4 [&_section]:border-t [&_section]:border-t-border [&_h2]:mt-0 [&_h2]:mx-0 [&_h2]:mb-2 [&_h2]:text-[length:15px] [&_h3]:mt-4 [&_h3]:mx-0 [&_h3]:mb-1.5 [&_h3]:text-ui";

export const settingsAside = "settings-hint [.settings-head>&]:col-span-full [.settings_.settings-head_&]:max-w-[64ch] [.settings_.settings-head_&]:mt-0.5 [.settings_.settings-head_&]:mx-0 [.settings_.settings-head_&]:mb-0 [.settings_.settings-head_&]:text-pretty [.settings-pane_.settings-row+&]:-mt-2 [.settings-pane_.settings-row+&]:mx-0 [.settings-pane_.settings-row+&]:mb-3 [.settings-pane_.settings-key_&]:-mt-2 [.settings-pane_.settings-key_&]:mx-0 [.settings-pane_.settings-key_&]:mb-3 [.settings-pane_.settings-row>&]:block [.settings-pane_.settings-row>span>&]:mt-0.5 [.settings-pane_.settings-row>span>&]:mx-0 [.settings-pane_.settings-row>span>&]:mb-0 [.settings-pane_section_section>h3+&]:mt-0.5 [.settings-pane_section_section>h3+&]:mx-0 [.settings-pane_section_section>h3+&]:mb-3 mt-1 mx-0 mb-3 text-muted-foreground text-body leading-body [.settings-key_&]:mt-0.5 [.grant-list_&]:m-0 [.accounts-empty_&]:mt-1 [.accounts-empty_&]:mx-0 [.accounts-empty_&]:mb-0 [.about_&]:text-muted-foreground [.about_&]:text-[length:inherit] [.about_&]:leading-[inherit]";

export const settingsLead = "settings-hint [.settings-head>&]:col-span-full [.settings_&]:max-w-[64ch] [.settings_.settings-head_&]:mt-0.5 [.settings_.settings-head_&]:mx-0 [.settings_.settings-head_&]:mb-0 [.settings_&]:text-pretty [.settings-pane_&]:max-w-[64ch] [.settings-pane_&]:text-pretty [.settings-pane_.settings-row+&]:-mt-2 [.settings-pane_.settings-row+&]:mx-0 [.settings-pane_.settings-row+&]:mb-3 [.settings-pane_.settings-key_&]:-mt-2 [.settings-pane_.settings-key_&]:mx-0 [.settings-pane_.settings-key_&]:mb-3 [.settings-pane_.settings-row>span>&]:block [.settings-pane_.settings-row>span>&]:mt-0.5 [.settings-pane_.settings-row>span>&]:mx-0 [.settings-pane_.settings-row>span>&]:mb-0 [.settings-pane_section_section>h3+&]:mt-0.5 [.settings-pane_section_section>h3+&]:mx-0 [.settings-pane_section_section>h3+&]:mb-3 mt-1 mx-0 mb-3 text-muted-foreground text-body leading-body [.settings-key_&]:mt-0.5 [.grant-list_&]:m-0 [.accounts-empty_&]:mt-1 [.accounts-empty_&]:mx-0 [.accounts-empty_&]:mb-0 [.about_&]:text-muted-foreground [.about_&]:text-[length:inherit] [.about_&]:leading-[inherit]";

export const settingsHint = "settings-hint [.settings-head>&]:col-span-full [.settings_.settings-head_&]:max-w-[64ch] [.settings_.settings-head_&]:mt-0.5 [.settings_.settings-head_&]:mx-0 [.settings_.settings-head_&]:mb-0 [.settings_.settings-head_&]:text-pretty [.settings-pane_&]:max-w-[64ch] [.settings-pane_&]:text-pretty [.settings-pane_.settings-row+&]:-mt-2 [.settings-pane_.settings-row+&]:mx-0 [.settings-pane_.settings-row+&]:mb-3 [.settings-pane_.settings-key_&]:-mt-2 [.settings-pane_.settings-key_&]:mx-0 [.settings-pane_.settings-key_&]:mb-3 [.settings-pane_.settings-row>span>&]:block [.settings-pane_.settings-row>span>&]:mt-0.5 [.settings-pane_.settings-row>span>&]:mx-0 [.settings-pane_.settings-row>span>&]:mb-0 [.settings-pane_section_section>h3+&]:mt-0.5 [.settings-pane_section_section>h3+&]:mx-0 [.settings-pane_section_section>h3+&]:mb-3 mt-1 mx-0 mb-3 text-muted-foreground text-body leading-body [.settings-key_&]:mt-0.5 [.grant-list_&]:m-0 [.accounts-empty_&]:mt-1 [.accounts-empty_&]:mx-0 [.accounts-empty_&]:mb-0 [.about_&]:text-muted-foreground [.about_&]:text-[length:inherit] [.about_&]:leading-[inherit]";

export const settingsHead = "settings-head grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 items-center mt-0 mx-0 mb-5 [&>h2]:col-[1] [&>:not(h2,_.settings-hint)]:col-[2] [&>:not(h2,_.settings-hint)]:row-[1] [.settings_&_h2]:m-0 [.settings_&_h2]:text-[length:15px] [.settings_&_h2]:font-medium [.settings_&_h2]:leading-[20px]";

export const noticeLine = "notice mt-4 mx-0 mb-0 text-muted-foreground [.connection-key_&]:m-0";

/** A button of words in a header bar (Create, a guest's Sign in): an icon and its words; a phone's has the icon alone. A link drawn so has no underline. */
export const barButton = "bar-button flex items-center gap-1.5 h-7 py-0 pr-3 pl-2 border-none rounded-full bg-transparent text-foreground no-underline [font-family:inherit] [font-weight:inherit] [font-style:inherit] leading-[inherit] text-ui [transition:background-color_80ms_ease-out] [&_svg]:flex-none [&_svg]:text-(color:--bar-icon) [&:is(:hover,_[aria-expanded='true'])]:bg-(color:--bar-hover) [&&.bar-button]:active:bg-(color:--bar-press) focus-visible:outline-none focus-visible:[box-shadow:0_0_0_2px_var(--muted)] max-desk:justify-center max-desk:w-7 max-desk:p-0";

export const barWords = "bar-words overflow-hidden text-ellipsis whitespace-nowrap max-desk:hidden";

export const headerMenu = "header-menu mt-1.5 [&.menu]:z-30 [&.menu]:max-w-[calc(100vw_-_24px)] [&.menu]:max-h-[calc(100dvh_-_72px_-_var(--safe-top))] [&.menu]:p-1.5 [&.menu]:rounded-[var(--kit-menu-radius)] [&.menu]:bg-(color:--kit-glass) [&.menu]:shadow-kit-menu [-webkit-backdrop-filter:var(--kit-menu-blur)] [backdrop-filter:var(--kit-menu-blur)] [scrollbar-width:none] dark:[&.menu]:shadow-kit-menu [&_.menu-item]:gap-1.5 [&_.menu-item]:min-h-[28.57px] [&.header-menu]:[&_.menu-item]:rounded-[12px] [&_.menu-item>svg:first-child]:text-inherit [&_.menu-separator]:my-1 [&_.menu-separator]:mx-2 [&_.menu-label]:text-caption [&_.menu-label]:leading-caption [&_.avatar]:w-5 [&_.avatar]:h-5 [&_.avatar]:border-none [&&.header-menu]:[&_.avatar]:text-[length:10px]";

/**
 * One of the header's bars: the app kit's pill (packages/ui/src/kit/kit.css .pill, as Decks' bar has them), drawn
 * with the kit's own tokens (--kit-*, packages/ui/src/kit/shared.css). A solid surface under one soft shadow whose
 * first ring is its edge: no border, no glass. What's in it is 28px, 2px in, 2px apart, its icons 16px in the kit's
 * icon ink; under the pointer a control takes the kit's hover ground, and its press ground when pressed. The bars
 * are 6px apart (.header).
 */
export const floatBar = "float-bar flex-none h-8 flex items-center gap-0.5 py-0 px-0.5 rounded-full bg-(color:--bar-surface) [box-shadow:var(--bar-shadow)]";

export const newAppProblem = "new-app-problem mt-0 mx-0 mb-2 text-danger";

export const newAppHead = "new-app-head flex items-center gap-2 m-0 text-[length:14px] [font-weight:inherit] leading-[20px] h-18 [&.new-app-head]:-ml-1 pb-4 [&.new-app-head]:[&_h2]:m-0 [&_h2]:[font-family:inherit] [&_h2]:text-[length:inherit] [&_h2]:[font-weight:inherit] [&_h2]:[font-style:inherit] [&_h2]:leading-[inherit] [&_svg]:w-4 [&_svg]:h-4";

export const homeGridCells = "home-grid [--icon:64px] grid-cols-[repeat(auto-fill,minmax(calc(var(--icon)_+_40px),1fr))] [grid-auto-rows:calc(var(--icon)_+_62px)] gap-1 w-full max-w-180 mx-auto [.home-grid>&]:contents [&&.home-grid]:empty:hidden [&>li[data-widget]]:col-[span_2] [&>li[data-widget]]:row-[span_2] [&&.home-grid]:[&>li[data-widget='medium']]:col-[span_4] [&&.home-grid.home-grid]:[&>li[data-widget='large']]:col-[span_4] [&&.home-grid]:[&>li[data-widget='large']]:row-[span_4] max-sm:[--icon:60px] max-sm:grid-cols-4";

export const appGrid = "app-grid [&>li:is([data-id='files'],_[data-id='store'],_[data-id='developer'],_[data-id='settings'],_.dock-end)_.icon-tile:not(.monogram)]:rounded-none [&>li:is([data-id='files'],_[data-id='store'],_[data-id='developer'],_[data-id='settings'],_.dock-end)_.icon-tile_img]:object-contain list-none m-0 p-0 grid [&>li.is-dragging]:opacity-35 [&>li.is-lifted_.icon-tile]:[transform:scale(1.08)] max-sm:gap-[24px_4px]";

export const iconTile = "icon-tile w-[var(--icon,72px)] h-[var(--icon,72px)] shrink-0 grid place-items-center overflow-hidden rounded-[22%] relative [&_img]:w-full [&_img]:h-full [&_img]:object-cover";

export const sheetLook = "sheet [--dialog-width:420px] [&>form:not(.dialog-actions)]:mt-5";

/** Home's grid of apps: as many cells across as fit, an icon over its name in each; a widget spans more. */
export const homeGrid = "home-grid [&.home-grid]:[--icon:64px] [&.home-grid]:grid-cols-[repeat(auto-fill,minmax(calc(var(--icon)_+_40px),1fr))] [grid-auto-rows:calc(var(--icon)_+_62px)] [&.home-grid]:gap-1 w-full max-w-180 [&.home-grid]:mx-auto [.home-grid>&]:contents [&&.home-grid]:empty:hidden [&>li[data-widget]]:col-[span_2] [&>li[data-widget]]:row-[span_2] [&&.home-grid]:[&>li[data-widget='medium']]:col-[span_4] [&&.home-grid.home-grid]:[&>li[data-widget='large']]:col-[span_4] [&&.home-grid]:[&>li[data-widget='large']]:row-[span_4] [&.home-grid.home-grid]:max-sm:[--icon:60px] [&.home-grid.home-grid]:max-sm:grid-cols-4";

/** The dock: the apps' icons on glass at the page's foot, growing under the pointer. */
export const dockGrid = "dock [&.app-grid]:[--icon:46px] [--dock-pad:7px] [--dock-gap:4px] [--glass:#7878801a] [--glass-low:#78788033] [--glass-light:#fffffff2] [--glass-rim:#ffffff8c] [--glass-shade:#00000024] [--dock-line:#00000012] [&.app-grid]:flex items-end [&.app-grid]:gap-0 max-w-full h-[calc(var(--icon)_+_2_*_var(--dock-pad))] [&.app-grid]:py-[var(--dock-pad)] [&.app-grid]:px-[calc(var(--dock-pad)_-_var(--dock-gap)_/_2)] rounded-[21px] [background:linear-gradient(var(--glass),var(--glass-low))] [box-shadow:inset_0_1.5px_0.5px_var(--glass-light),inset_0_0_0_1px_var(--glass-rim),inset_0_-14px_16px_-12px_var(--glass-light),inset_0_14px_20px_-16px_var(--glass-light),inset_0_0_22px_#ffffff40,0_0_0_0.5px_var(--glass-shade),0_2px_5px_#0000000f,0_16px_40px_var(--glass-shade)] [-webkit-backdrop-filter:blur(22px)_saturate(2.4)_brightness(1.06)] [backdrop-filter:blur(22px)_saturate(2.4)_brightness(1.06)] pointer-events-auto [&.app-grid]:[transition:padding_140ms_cubic-bezier(0.22,1,0.36,1)] dark:[&.app-grid]:[--glass:#ffffff29] dark:[&.app-grid]:[--glass-low:#ffffff0f] dark:[&.app-grid]:[--glass-light:#ffffff59] dark:[&.app-grid]:[--glass-rim:#ffffff24] dark:[&.app-grid]:[--glass-shade:#00000073] dark:[&.app-grid]:[--dock-line:#ffffff21] data-over:[--glass:#78788033] data-over:[--glass-low:#7878804d] dark:[&.app-grid[data-over]]:[--glass:#ffffff3d] dark:[&.app-grid[data-over]]:[--glass-low:#ffffff1f] [&_li]:[--grow:1] [&_li]:[--shift:0px] [&_li]:relative [&_li]:[flex:0_1_calc(var(--icon)_+_var(--dock-gap))] [&_li]:w-[calc(var(--icon)_+_var(--dock-gap))] [&_li]:min-w-0 [&_li]:py-0 [&_li]:px-[calc(var(--dock-gap)_/_2)] [&_li_.icon-tile]:w-full [&_li_.icon-tile]:h-auto [&_li_.icon-tile]:aspect-square [&_li_.icon-tile]:[scale:var(--grow)] [&_li_.icon-tile]:[translate:var(--shift)_0] [&_li_.icon-tile]:[transform-origin:50%_100%] [&_li_.icon-tile]:[transition:scale_140ms_cubic-bezier(0.22,1,0.36,1),translate_140ms_cubic-bezier(0.22,1,0.36,1),transform_0.16s_ease,filter_0.16s_ease,box-shadow_0.16s_ease] [&_li::after]:[translate:var(--shift)_0] [&_li::after]:[transition:translate_140ms_cubic-bezier(0.22,1,0.36,1)] [&_:is(.update-badge,_.status-badge)]:[translate:var(--shift)_0] [&.dock]:[&_:is(.update-badge,_.status-badge)]:[transition:translate_140ms_cubic-bezier(0.22,1,0.36,1)] [&_li:has(:focus-visible)]:[--grow:1.08] can-hover:[:root:not(.app-reordering)_&:has(li:hover)]:px-[calc(var(--dock-pad)_-_var(--dock-gap)_/_2_+_19px)] can-hover:[:root:not(.app-reordering)_&_li:hover]:[--grow:1.36] can-hover:[:root:not(.app-reordering)_&_li:hover~li]:[--shift:19px] can-hover:[&&.dock]:[:root:not(.app-reordering)_&_li:has(~_li:hover)]:[--shift:-19px] can-hover:[:root:not(.app-reordering)_&_li:hover+li+li]:[--grow:1.05] can-hover:[&.dock]:[:root:not(.app-reordering)_&_li:hover+li+li]:[--shift:18px] can-hover:[&&.dock]:[:root:not(.app-reordering)_&_li:has(+_li_+_li:hover)]:[--grow:1.05] can-hover:[&&.dock.dock]:[:root:not(.app-reordering)_&_li:has(+_li_+_li:hover)]:[--shift:-18px] can-hover:[:root:not(.app-reordering)_&_li:hover+li]:[--grow:1.16] can-hover:[&&.dock.dock]:[:root:not(.app-reordering)_&_li:hover+li]:[--shift:13px] can-hover:[&&.dock]:[:root:not(.app-reordering)_&_li:has(+_li:hover)]:[--grow:1.16] can-hover:[&&.dock.dock.dock]:[:root:not(.app-reordering)_&_li:has(+_li:hover)]:[--shift:-13px] motion-reduce:[transition:none]! [&.dock]:motion-reduce:[&_li_.icon-tile]:[transition:none]! [&.dock.dock]:motion-reduce:[&_li::after]:[transition:none]! [&.dock.dock.dock]:motion-reduce:[&_:is(.update-badge,_.status-badge)]:[transition:none]! empty:min-w-[calc(var(--icon)_+_2_*_var(--dock-pad))]";

export const pageSkeletonLines = "page-skeleton-lines flex-1 min-w-0 flex flex-col gap-2";

export const pageSkeletonRow = "page-skeleton-row flex items-center gap-3 mt-2";

export const panelHandle = "panel-handle relative z-2 flex-none flex items-center justify-center w-px bg-border outline-none after:content-[''] after:absolute after:inset-y-0 after:-inset-x-1 [&.panel-handle]:before:content-[''] before:flex-none before:w-1 before:h-6 before:rounded-sm before:bg-border before:opacity-0 before:[transition:opacity_100ms_ease-in-out] [&:is([data-separator='hover'],_[data-separator='active'],_[data-separator='focus'],_:focus-visible)::before]:opacity-100 aria-[orientation=horizontal]:w-full aria-[orientation=horizontal]:h-px aria-[orientation=horizontal]:[&::after]:-inset-y-1 aria-[orientation=horizontal]:[&::after]:inset-x-0 aria-[orientation=horizontal]:[&::before]:w-6 aria-[orientation=horizontal]:[&::before]:h-1";

export const appInfoMore = "app-info-more [.app-info_&]:absolute [.app-info_&]:top-1.5 [.app-info_&]:right-1.5 [.app-info_&]:grid [.app-info_&]:place-items-center [.app-info_&]:w-7 [.app-info_&]:h-7 [.app-info_&]:rounded-[50%] [.app-info_&]:text-muted-foreground [.app-info_&]:[transition:background-color_80ms_ease-out] [.app-info_&:is(:hover,_:focus-visible,_[aria-expanded='true'])]:bg-(color:--start-tile-2) can-hover:[.app-info_.new-app-cards>li:not(:hover)>&:not(:focus-visible,_[aria-expanded='true'])]:opacity-0";

export const newAppCard = "new-app-card [--icon:72px] grid place-items-center aspect-[7/5] mb-3 border border-(color:--start-card-edge) rounded-[10px] [background:var(--start-card)_padding-box] [transition:background-color_80ms_ease-out] [.new-app-cards_button:is(:hover,_:active):not(:disabled)>&]:bg-(color:--start-tile-2) [.new-app-cards_button[aria-busy]>&]:bg-(color:--start-tile-2) [&.new-app-card]:[.new-app-cards_button:focus-visible>&]:bg-(color:--start-tile-3) @max-[430px]:[--icon:56px] [.app-info_&]:[--icon:56px] [.app-info_&]:mb-2.5";

export const newAppCards = "new-app-cards grid grid-cols-[repeat(3,1fr)] gap-[24px_16px] m-0 pt-3 px-0 pb-0 list-none [&_button]:w-full [&_button]:text-inherit [&_button]:leading-[20px] [&_button]:text-center [&_button:disabled:not([aria-busy])]:opacity-50 [&.new-app-cards]:@max-[640px]:grid-cols-[repeat(2,1fr)] @max-[640px]:gap-[20px_12px] [&.new-app-cards]:[.app-info_&]:grid-cols-[repeat(4,1fr)] [.app-info_&]:gap-[20px_12px] [.app-info_&]:pt-3.5 [&.new-app-cards.new-app-cards]:@max-[640px]:[.app-info_&]:grid-cols-[repeat(3,1fr)] [&&.new-app-cards.new-app-cards.new-app-cards]:@max-[430px]:[.app-info_&]:grid-cols-[repeat(2,1fr)] [.app-info_&>li]:relative";

export const newAppClose = "new-app-close [.new-app_&]:sticky z-2 top-3.5 float-right [.new-app_&]:w-8 [.new-app_&]:h-8 mt-3.5 -mr-0.5 -mb-10.5 ml-0 [.new-app_&]:rounded-[50%] [.new-app_&]:text-(color:--start-close) [.new-app_&:is(:hover,_:focus-visible)]:bg-(color:--start-tile) [&&.new-app-close]:[.new-app_&:active]:bg-(color:--start-tile-3)";

export const newAppScroll = "new-app-scroll [&_button]:h-auto [&_button]:p-0 [&_button]:border-0 [&_button]:rounded-none [&_button]:[background:none] [&_button]:text-inherit [&_button]:[font-family:inherit] [&_button]:text-[length:inherit] [&_button]:[font-weight:inherit] [&_button]:[font-style:inherit] [&_button]:leading-[inherit] h-full pt-0 px-4 pb-6 [overflow:hidden_auto] [overscroll-behavior:contain] [scroll-padding:64px_0_24px] [scrollbar-color:var(--start-tile-2)_transparent] [scrollbar-width:thin] [container-type:inline-size] max-xs:pb-[calc(24px_+_env(safe-area-inset-bottom))]";

export const appInfo = "app-info [&_small]:block [&_small]:text-muted-foreground [&_small]:text-[length:12.5px] [&_small]:leading-[17px] [&_button.ghost]:flex-none [&_button.ghost]:min-h-7 [&_button.ghost]:py-1 [&_button.ghost]:px-3 [&_button.ghost]:rounded-[999px] [&_button.ghost]:bg-(color:--start-tile) [&_button.ghost]:text-ink [&_button.ghost]:text-[length:13px] [&_button.ghost]:leading-[18px] [&_button.ghost]:whitespace-nowrap [&_button.ghost]:[transition:background-color_80ms_ease-out] [&_button.ghost:is(:hover,_:focus-visible):not(:disabled)]:bg-(color:--start-tile-2) [&_button.ghost:disabled]:text-ink-subtle";

export const newApp = "new-app [--start-ground:#e9e7e8] [--start-edge:#ebebeb] [--start-tile:#0000000b] [--start-tile-2:#00000014] [--start-tile-3:#0000001f] [--start-card:#f3f3f3] [--start-card-edge:#0000000c] [--start-close:#7f7d7e] [&.dialog]:w-[min(800px,100vw_-_32px)] h-[min(560px,var(--vv-height,100dvh)_-_32px)] [&.dialog]:max-h-none m-auto [&.dialog]:p-0 overflow-hidden [&.dialog]:bg-(color:--start-ground) [&.dialog]:[box-shadow:inset_0_0_0_1px_var(--start-edge),0_0_0_0.5px_#0000001a,0_4px_4px_#0000000a,0_8px_12px_#00000003] dark:[&.dialog]:[--start-ground:#2b2b2c] dark:[&.dialog]:[--start-edge:#ffffff14] dark:[&.dialog]:[--start-tile:#ffffff12] dark:[&.dialog]:[--start-tile-2:#ffffff1c] dark:[&.dialog]:[--start-tile-3:#ffffff29] dark:[&.dialog]:[--start-card:#353536] dark:[&.dialog]:[--start-card-edge:#ffffff0f] dark:[&.dialog]:[--start-close:#9c9c9c] [&.dialog::backdrop]:bg-[#0000004d] max-xs:top-auto max-xs:right-0 max-xs:bottom-0 max-xs:left-0 [&.new-app.new-app]:max-xs:w-full max-xs:h-[calc(var(--vv-height,100dvh)_-_44px)] max-xs:m-0 max-xs:rounded-[20px_20px_0_0] max-xs:open:[animation:new-app-sheet-in_320ms_cubic-bezier(0.22,1,0.36,1)_backwards]";

export const monogramTile = "monogram bg-[oklch(0.62_0.11_var(--hue))] text-white text-[length:calc(var(--icon,72px)_*_0.42)] font-book tracking-[-0.02em]";

export const chatShimmer = "chat-shimmer inline-block text-ink-subtle [background:linear-gradient(90deg,var(--ink-subtle)_42%,var(--ink)_50%,var(--ink-subtle)_58%)_100%_0_/_300%_100%_no-repeat] [-webkit-background-clip:text] [background-clip:text] [-webkit-text-fill-color:transparent] [animation:chat-shimmer_2s_linear_infinite] [.chat-thinking_&]:[animation:chat-shimmer_2s_linear_infinite,chat-thinking-in_350ms_cubic-bezier(0.22,1,0.36,1)_both] motion-reduce:[animation:none]! [&.chat-shimmer]:motion-reduce:[.chat-thinking_&]:[animation:none]!";

export const appFieldError = "app-field-error [.create-app-name+&]:ml-15 mt-1.5 mx-3.5 mb-0 text-ui leading-ui text-danger [animation:field-error-in_150ms_ease-out] motion-reduce:[animation:none]!";

export const panelTitle = "panel-title min-w-0 py-0 px-1 font-book overflow-hidden text-ellipsis whitespace-nowrap";

export const homeTab = "home-tab hover:bg-(color:--bar-hover) [&.active]:bg-selected h-7 rounded-full [transition:background-color_150ms_cubic-bezier(0.215,0.61,0.355,1)] [--icon:20px] flex-none flex items-center gap-1.5 py-0 pr-2.5 pl-1 text-foreground no-underline outline-none [-webkit-touch-callout:none] select-none focus-visible:[box-shadow:0_0_0_2px_var(--muted)] max-desk:justify-center [&_.icon-tile]:rounded-xs";

export const chatError = "chat-error [.ask-ai-reply_*+&]:mt-0 text-danger [*+&]:mt-2.5";

export const devCount = "dev-count [:is(.dev-head_h2,_.dev-group_h3)>&]:ml-1.5 [:is(.dev-head_h2,_.dev-group_h3)>&]:font-normal [:is(.dev-head_h2,_.dev-group_h3)>&]:tracking-[0] text-muted-foreground text-ui tabular-nums";

export const appMessage = "app-message absolute inset-0 z-1 flex flex-col items-center justify-center gap-3 py-6 px-4 text-center text-muted-foreground text-ui bg-background [&_h2]:m-0 [&_h2]:text-foreground [&_h2]:text-heading [&_p]:max-w-130 [&_p]:m-0 [&_p]:wrap-anywhere [&[role='alert']_p]:text-danger [&&_p[role='alert']]:text-danger [&_button.danger]:border-transparent [&_button.danger]:bg-danger-soft [&_button.danger]:text-danger";

export const pageWait = "page-wait flex-1 min-w-0";

export const activeLook = "active [&:is(.home-tab,_.app-tab)]:bg-selected [.app-host.active_&]:visible";

export const agentsError = "agents-error text-danger text-ui";

export const agentsEmpty = "agents-empty mt-1 mx-0 mb-2 text-muted-foreground text-ui [.agents-tools_&]:mt-0 [.agents-tools_&]:mx-0 [.agents-tools_&]:mb-1";

export const appPane = "app-pane absolute inset-0 flex flex-col bg-background invisible";

export const appLoading = "app-loading [&.app-message]:items-stretch [&.app-message]:justify-start [&.app-message]:p-0 [&.app-message]:text-start [&.app-message]:[background:linear-gradient(var(--bg),var(--bg))] [&>.page-skeleton]:opacity-0 [&>.page-skeleton]:[animation:app-loading-in_0.3s_ease_0.4s_forwards] [.app-stage_&]:absolute [.app-stage_&]:inset-0 [.app-stage_&]:grid [.app-stage_&]:place-items-center [.app-stage_&]:text-muted-foreground [.app-stage_&]:text-ui";

export const appStage = "app-stage relative flex-1 flex bg-background";

/** An app's frame: hidden through its boot and navigation, shown once loaded (the code adds loaded) or while its pane is open. */
export const appFrame = "app-frame [&.loaded]:visible [.app-host:not(.active)_&]:invisible! [.app-pane:not(.active)_&]:invisible! [.app-pane_&]:visible [.app-host_.app-pane.behind_&]:visible! flex-1 w-full [border:none] bg-transparent [color-scheme:light_dark] invisible";

/** A page that opens a shared file, when it has something to say or ask: its lines together, in the middle. */
export const shareOpen = "share-open flex-1 min-w-0 flex flex-col items-center justify-center gap-3 p-4 text-center [&_h2]:m-0 [&_p]:m-0 [&_p]:max-w-130 [&_p]:text-pretty [&_p]:wrap-anywhere";

/** Home's page, and an agent session's, which is a Home too: a column under the bar, its icons sized by the View menu. */
export const homeLook = "home w-full relative pt-6 px-4 pb-2 flex flex-col max-desk:pb-3 desk:[&[data-size='small']_.home-grid]:[--icon:48px] [&.home]:desk:[&[data-size='large']_.home-grid]:[--icon:88px] [&[data-size='small']_.home-column]:[--row:28px] [&&.home]:[&[data-size='large']_.home-column]:[--row:48px]";

// The Share and History sheets: a list of rows, each with a name over a line of small print and a quiet button, then a footer that says how it went.
export const sharingPeople = "sharing-people list-none m-0 p-0 grid gap-0.5 max-h-[min(264px,36dvh)] overflow-y-auto [overscroll-behavior:contain] [&_li]:min-h-11 [&_li]:flex [&_li]:items-center [&_li]:gap-3 [&.sharing-people]:[&_li]:min-w-0";

export const sharingWho = "sharing-who flex-1 min-w-0 flex flex-col items-start leading-[1.35] [&_small]:max-w-full [&.sharing-who]:[&_small]:text-caption [&.sharing-who]:[&_small]:text-muted-foreground [&_small]:wrap-anywhere max-xs:[.sharing-link_&]:basis-[calc(100%_-_44px)]";

export const sharingName = "sharing-name max-w-full overflow-hidden text-ellipsis whitespace-nowrap";

export const sharingSecondary = "sharing-secondary flex-none h-8.5 py-0 px-3.5 border border-border rounded-sm bg-background [&.sharing-secondary]:[button&]:text-foreground [&:hover:not(:disabled)]:bg-subtle [.sharing-agents_&]:h-7.5 [.sharing-agents_&]:py-0 [.sharing-agents_&]:px-3";

export const sharingQuiet = "sharing-quiet m-0 text-ui text-muted-foreground flex-1 [.sharing-leave_&]:min-w-0";

export const sharingStatus = "sharing-status flex-1 min-w-0 m-0 text-ui text-muted-foreground";
