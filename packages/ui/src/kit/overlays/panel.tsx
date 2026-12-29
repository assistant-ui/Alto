import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { escapes } from "../../keys";
import { cx } from "../cx";
import { IconButton } from "../controls/icon-button";

/** How wide a panel can be made, and is until somebody does. */
const [NARROWEST, WIDEST, USUAL] = [264, 480, 296];

/**
 * A panel beside what it is about, or a sheet under it on a narrow page (`sheet`, else by the window's width; `top` is where
 * the sheet starts). Escape closes it, and a sheet is dragged down to close too. The page leaves it its room: it floats over
 * what is there. `actions` go before Close. `left`: at the window's left side, where it comes in from, so a page can have one
 * open at each side. `width`: how wide it is beside the page, for one that holds more than a column of fields (296 without); a
 * sheet is as wide as its window. `onWidth`: its inner edge can be dragged, or stepped with the arrow keys, to another width,
 * up to `most`; two presses there make it as wide as it `usually` is.
 *
 * For what is selected, `cover` is a picture of it, over its name, and `about` a line under that. `of` says which it is, so that
 * another one fades in. The panel is then only as tall as what is in it. `foot`: the one thing to do with it, always in sight.
 * What is in it goes in `SettingsSection`s, a `SettingsRow` for each thing.
 */
export function Panel({ name, about, cover, of, foot, sheet, left, width, onWidth, usually = USUAL, most, top = "40%", actions, onClose, children }: { name: string; about?: ReactNode; cover?: ReactNode; of?: string; foot?: ReactNode; sheet?: boolean; left?: boolean; width?: number; onWidth?: (width: number) => void; usually?: number; most?: number; top?: number | string; actions?: ReactNode; onClose: () => void; children: ReactNode }) {
  const narrow = useNarrow();
  const isSheet = sheet ?? narrow;
  const node = useRef<HTMLElement>(null);
  const from = useRef<number>(undefined);
  const [down, setDown] = useState(0);
  const [held, setHeld] = useState(false);
  useLayoutEffect(() => {
    const self = node.current!;
    const from = document.activeElement as HTMLElement | null;
    // Opened with the keyboard, it has the focus next, and gives it back.
    if (from?.matches("button:focus-visible")) self.focus({ preventScroll: true });
    return () => {
      if (!self.contains(document.activeElement)) return;
      from?.focus({ preventScroll: true });
      // What opened it may be hidden until the page is drawn without it. By then the focus may be somewhere else, and stays.
      queueMicrotask(() => document.activeElement === document.body && from?.focus({ preventScroll: true }));
    };
  }, []);
  function onKeyDown(e: KeyboardEvent) {
    // A popup opened from it has the first Escape, and an input method has its own.
    if (!escapes(e) || (e.target as Element).closest("[popover]")) return;
    e.preventDefault();
    onClose();
  }
  const letGo = () => {
    if (from.current === undefined) return;
    from.current = undefined;
    setHeld(false);
    if (down < 80) return setDown(0);
    setDown(window.innerHeight);
    setTimeout(onClose, 200);
  };
  const drag = isSheet && {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (!e.isPrimary || (e.target as Element).closest("button, a, input")) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      from.current = e.clientY;
      setHeld(true);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => from.current !== undefined && setDown(Math.max(0, e.clientY - from.current)),
    onPointerUp: letGo,
    onPointerCancel: letGo,
  };
  return (
    <aside
      ref={node}
      className={cx("panel", isSheet ? "is-sheet" : left && "is-left", !!cover && "has-cover", held && "is-held")}
      style={{ "--top": typeof top === "number" ? `${top}px` : top, ...(width && { "--panel-width": `${width}px` }), ...(isSheet && down && { transform: `translateY(${down}px)` }) } as CSSProperties}
      tabIndex={-1}
      aria-label={name}
      onKeyDown={onKeyDown}
    >
      <header className={cx("panel-head", !!cover && "is-cover")} {...drag}>
        {cover && (
          <span key={of} className="panel-cover">
            {cover}
          </span>
        )}
        <div key={`${of} name`} className="panel-title">
          <h2>{name}</h2>
          {about && <p>{about}</p>}
        </div>
        <span className="panel-actions">
          {actions}
          {/* Hugeicons' cross, not the kit's own heavier one: it stands beside the panel's actions, whose icons are theirs. */}
          <IconButton icon={Cancel01Icon} label="Close" onClick={onClose} />
        </span>
      </header>
      <div className={cx("panel-body", !!foot && "has-foot")}>
        <div key={of} className={cx("panel-parts", of !== undefined && "is-of")}>
          {children}
        </div>
      </div>
      {foot && <footer className="panel-foot">{foot}</footer>}
      {onWidth && !isSheet && <PanelSize name={name} left={left} width={width ?? usually} usually={usually} most={most} onWidth={onWidth} />}
    </aside>
  );
}

/** The inner edge of a panel, to make it wider or narrower: in the Panel, or in what stands where one does (alto-ui/ask-alto.tsx). */
export function PanelSize({ name, left, width, usually = USUAL, most = WIDEST, onWidth }: { name: string; left?: boolean; width: number; usually?: number; most?: number; onWidth: (width: number) => void }) {
  const size = (to: number) => onWidth(Math.round(Math.max(NARROWEST, Math.min(most, to))));
  return (
    <div
      className="panel-size"
      role="separator"
      aria-orientation="vertical"
      aria-label={`Width of ${name}`}
      aria-valuenow={width}
      aria-valuemin={NARROWEST}
      aria-valuemax={most}
      tabIndex={0}
      onPointerDown={(e) => e.button === 0 && e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const box = e.currentTarget.parentElement!.getBoundingClientRect();
        size(left ? e.clientX - box.left : box.right - e.clientX);
      }}
      onDoubleClick={() => size(usually)}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        size(width + ((e.key === "ArrowLeft") === !left ? 16 : -16));
      }}
    />
  );
}

// None on a server, which may render the kit: there no page is narrow, until the browser says.
const NARROW = globalThis.matchMedia?.("(max-width: 720px)");
/** Whether the page is too narrow for a panel beside what is on it. */
export const useNarrow = () =>
  useSyncExternalStore(
    (changed) => (NARROW.addEventListener("change", changed), () => NARROW.removeEventListener("change", changed)),
    () => NARROW.matches,
    () => false,
  );
