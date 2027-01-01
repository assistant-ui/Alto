// The shell's panels under the header. Keep the resizable groups used by Developer and Settings off Home.
import { useEffect, useInsertionEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type Ref } from "react";
import { glass } from "./looks";

/** A phone, or a window as narrow: the right panel is a sheet, as Alto's sidebar is (the sheets' utilities have the same width). */
export const NARROW = "(max-width: 760px)";
const watchNarrow = (changed: () => void) => {
  const query = matchMedia(NARROW);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};
export const useIsMobile = () => useSyncExternalStore(watchNarrow, () => matchMedia(NARROW).matches);

/**
 * How a panel under the header comes and goes. One that the page makes room for moves by its place, as the page and the
 * header do: a transform would be the compositor's, ahead of them by a frame, or by many while the page is busy, with a
 * gap between. One over the page has nothing to keep up with.
 */
const comes = {
  left: "left-(--here) starting:left-(--away) inert:left-(--away) motion-safe:[transition:left_300ms_var(--kit-ease)]",
  right: "right-(--here) starting:right-(--away) inert:right-(--away) motion-safe:[transition:right_300ms_var(--kit-ease)]",
  leftOver: "left-(--here) [translate:0_0] starting:[translate:calc(-100%_-_8px)_0] inert:[translate:calc(-100%_-_8px)_0] motion-safe:[transition:translate_300ms_var(--kit-ease)]",
  rightOver: "right-(--here) [translate:0_0] starting:[translate:calc(100%_+_8px)_0] inert:[translate:calc(100%_+_8px)_0] motion-safe:[transition:translate_300ms_var(--kit-ease)]",
  sheet: "[translate:0_0] starting:[translate:0_calc(100%_+_8px)] inert:[translate:0_calc(100%_+_8px)] motion-safe:[transition:translate_300ms_var(--kit-ease)]",
};

/**
 * Has the shell say that an edge in it is dragged (`data-sizing` on `.shell`): what stands beside the panel keeps up with no easing, and no
 * frame takes the pointer. Not asked there with :has(), for which Chrome styles the whole shell again each time an element is put in it or
 * taken out. An insertion effect, so it is there before any layout effect of the same change measures the page.
 */
export function useSizing(how: "drag" | "snap" | undefined) {
  useInsertionEffect(() => {
    const shell = how && document.querySelector<HTMLElement>(".shell");
    if (!shell) return;
    shell.dataset.sizing = how;
    return () => void delete shell.dataset.sizing;
  }, [how]);
}

/** How long a panel under the header takes to come and go: as long as the page takes to make its room (the shell's `.main`). */
const SLIDE = 300;

/**
 * A panel under the shell's header, as an app has one under its bar (the kit's Panel, in Pages): a card along the
 * window's left or right side, 8px in, which comes in from that side as the kit's does, and leaves the same way. The page
 * keeps to the room that is left (the shell's `.main`), so the card covers none of it. Its inner edge is the kit's Panels'
 * handle: a grip under the pointer, a drag that sizes it, and one past half its least width that snaps it shut, or
 * open again before it is let go; the arrow keys size it too. Shut by a drag, it is next as wide as before that drag.
 * What is in it stays till it has left. `floating`: over the page for a moment, which keeps its room, under a menu's shadow. `flat`: no card but a column, from the header to the
 * window's foot, against its own side, with a line where the page begins. `clear`: of glass, as the header is but clearer, so what is behind it shows through, blurred, and the grounds in it are washes of the ink and the blue. `sheet`: on a phone, a card at the foot of the page, as wide as it is, over
 * what is there.
 */
export function UnderPanel({ at = "left", sheet, floating, flat = false, clear, label, open, onOpen, width, limits: [min, max], onWidth, className = "", ref, children }: {
  at?: "left" | "right";
  sheet?: boolean;
  floating?: boolean;
  flat?: boolean;
  clear?: boolean;
  label: string;
  open: boolean;
  /** A drag shut it, or opened it again. */
  onOpen: (open: boolean) => void;
  /** How wide it is, in px, and the least and most a drag makes it. */
  width: number;
  limits: readonly [min: number, max: number];
  onWidth: (width: number) => void;
  className?: string;
  ref?: Ref<HTMLElement>;
  children?: ReactNode;
}) {
  const [there, setThere] = useState(open);
  // On its way out it looks as it did while it was open.
  const [column, setColumn] = useState(flat);
  if (open && column !== flat) setColumn(flat);
  if (open && !there) setThere(true);
  // Open from the start, as the page came with it, it is in its place: only one that somebody opens comes in.
  const [still, setStill] = useState(open);
  if (!open && still) setStill(false);
  // The drag that is on: where the card's outer side is to the pointer, and how wide the card was.
  const drag = useRef<{ side: number; width: number }>(undefined);
  const [held, setHeld] = useState(false);
  // Just snapped: the page eases to its new room, where it otherwise keeps up with the pointer.
  const [snapped, setSnapped] = useState(false);
  useEffect(() => {
    if (!snapped) return;
    const timer = setTimeout(() => setSnapped(false), SLIDE);
    return () => clearTimeout(timer);
  }, [snapped, open]);
  const sizing = held ? (snapped || !open ? "snap" : "drag") : undefined;
  useSizing(sizing);
  const resize = useRef(onWidth);
  resize.current = onWidth;
  useEffect(() => {
    if (open || held) return;
    const timer = setTimeout(() => {
      setThere(false);
      if (drag.current) resize.current(drag.current.width);
      drag.current = undefined;
    }, SLIDE);
    return () => clearTimeout(timer);
  }, [open, held]);
  if (!there) return null;

  const edge = column ? `var(--safe-${at})` : `max(8px, var(--safe-${at}))`;
  const place: CSSProperties = sheet ? {} : column ? { width: `calc(${width}px + ${edge})`, [at === "left" ? "paddingLeft" : "paddingRight"]: edge } : { width };
  // Where it is along its side, and where it goes to and comes from.
  const [here, away] = column ? ["0px", `calc(-${width}px - ${edge})`] : [edge, `calc(${edge} - ${width + 8}px)`];
  const fit = (to: number) => Math.round(Math.min(max, Math.max(min, to)));
  const letGo = () => {
    setHeld(false);
    if (open) drag.current = undefined;
  };
  return (
    <>
      <aside
        ref={ref}
        className={`under-panel absolute z-5 ${column ? `top-[var(--header-h)] bottom-0 pb-[var(--safe-bottom)] ${at === "left" ? "[box-shadow:1px_0_color-mix(in_srgb,var(--fg)_8%,transparent)]" : "[box-shadow:-1px_0_color-mix(in_srgb,var(--fg)_8%,transparent)]"}` : `${sheet ? "inset-x-2 max-h-[60%] shadow-kit-menu" : `top-[calc(var(--header-h)_+_5px)] ${floating ? "shadow-kit-menu" : "shadow-kit-pill"}`} bottom-[max(8px,var(--safe-bottom))] rounded-[16px]`} flex flex-col overflow-hidden ${clear ? `${glass} [--glass:42%] [--kit-hover:color-mix(in_srgb,var(--fg)_7%,transparent)] [--kit-tint:color-mix(in_srgb,var(--kit-blue)_12%,transparent)]` : "bg-kit-surface"} ${comes[sheet ? "sheet" : floating ? (`${at}Over` as const) : at]} ${still ? "[transition:none]!" : ""} ${className}`}
        style={{ "--here": here, "--away": away, ...place } as CSSProperties}
        aria-label={label}
        data-flat={column || undefined}
        inert={!open}
      >
        {children}
      </aside>
      {/* Its inner edge: 8px to take hold of, and the kit's grip in its middle under the pointer. */}
      {!sheet && (
        <div
          className={`panel-edge absolute z-6 ${column ? "top-[var(--header-h)] bottom-0" : "top-[calc(var(--header-h)_+_21px)] bottom-6"} w-2 cursor-col-resize touch-none outline-none after:content-[''] after:absolute after:top-1/2 after:left-1/2 after:w-1 after:h-6 after:rounded-full after:[translate:-50%_-50%] after:bg-[color-mix(in_srgb,var(--kit-ink-3)_60%,var(--kit-surface))] after:opacity-0 after:[transition:opacity_150ms_ease-out] ${open ? "[&:is(:hover,:focus-visible,[data-sizing])]:after:opacity-100" : held ? "" : "pointer-events-none"}`}
          style={{ [at]: `calc(${edge} + ${width - 4}px)` }}
          role="separator"
          tabIndex={open ? 0 : -1}
          aria-orientation="vertical"
          aria-label={`Width of ${label}`}
          aria-valuenow={width}
          aria-valuemin={min}
          aria-valuemax={max}
          // A drag of it selects no words on its way.
          onMouseDown={(e) => e.preventDefault()}
          data-sizing={sizing}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { side: at === "left" ? e.clientX - width : e.clientX + width, width };
            setHeld(true);
          }}
          onPointerMove={(e) => {
            if (!held || !drag.current) return;
            const to = at === "left" ? e.clientX - drag.current.side : drag.current.side - e.clientX;
            const opens = to >= min / 2;
            if (opens !== open) {
              setSnapped(true);
              onOpen(opens);
            }
            if (opens) onWidth(fit(to));
          }}
          onPointerUp={letGo}
          onPointerCancel={letGo}
          onKeyDown={(e) => {
            if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
            e.preventDefault();
            onWidth(fit(width + ((e.key === "ArrowRight") === (at === "left") ? 16 : -16)));
          }}
        />
      )}
    </>
  );
}
