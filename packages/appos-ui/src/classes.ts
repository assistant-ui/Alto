/*
 * Repeated looks, as class strings: a component that draws one of these takes it from here (and adds its own size or
 * spacing with cn) rather than spelling it again. Full class names, so Tailwind sees them.
 */

/** A card on a page (a stat, a settings section): the page's color, a hairline and a soft shadow. */
export const PANEL = "rounded-xl border border-foreground/[0.08] bg-background p-4 shadow-xs dark:bg-foreground/[0.03]";

/** A segmented control (a range, a scope, a page's sections): the track, each segment, and the picked one. */
export const SEGMENTS = "flex shrink-0 items-center gap-0.5 rounded-lg bg-foreground/[0.05] p-0.5";
export const SEGMENT =
  "rounded-md px-2.5 py-1 text-xs font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:py-1.5";
export const SEGMENT_ON = "bg-background text-foreground shadow-xs dark:bg-foreground/[0.1]";

/** How a menu or popover opens and closes: a quick fade and zoom from where it hangs. */
export const MENU_MOTION = "duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95"
