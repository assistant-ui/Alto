// The files Home shows as widgets (HomePin), themselves: each is the file in its own
// app, read-only, in a frame of its own (showFileIn), small, so a board or a page is seen whole.
//
// The frames are laid over their widgets' cards, as a page one app shows of another's is laid over its slot,
// and are not in the cards: a drag reorders Home's icons, and a frame moved in the document starts over. Nothing in
// one takes a press: the widget under it opens the file, and a drag moves it. While icons are in hand the frames are
// out of the way, and each is back over its card once they have settled.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { accountNow, onAccount } from "../../account/session";
import type { LiveFile } from "../livefile/records";
import { NOT_DRAWN } from "../../runtime/sandbox/picture";

/** What a widget's card names its slot by: its icon's key on Home. */
export const WIDGET_SLOT = "data-widget-slot";

/** `shown`: its file is drawn. `still`: its app draws none (`drawn`), so its icon stands for it. `failed`: it can't be (its app is gone, the file is, or its app says why). */
export type WidgetState = "shown" | "still" | "failed";

export interface FileWidget {
  /** Its icon's key on Home, which its card's slot carries. */
  key: string;
  /** Its size (HomePin): a larger one shows the file larger. */
  size: "small" | "medium" | "large";
  /** What the frame runs: the file's app here, and the live file it runs as (none: the app's own start page, or with `path` that page of it). Rejects when the file can't be shown. */
  show: () => Promise<{ appId: string; liveFile?: LiveFile; path?: string }>;
}

/** How much smaller than a page each size's frame is drawn (.widget-frame's --k). */
export const WIDGET_SCALE = { small: 0.34, medium: 0.42, large: 0.5 };
/** A widget's sizes, as its menu has them (MenuChoices). */
export const WIDGET_SIZES = [
  { value: "small", label: "Small widget", icon: "square" },
  { value: "medium", label: "Medium widget", icon: "rectangular" },
  { value: "large", label: "Large widget", icon: "layout-bottom" },
] as const;

/** Runs the file `show` names in `box`, itself, read-only, for as long as it is on the page. `key`: another one starts anew. Answers whether it is drawn, or can't be. */
function useLiveFile(box: RefObject<HTMLElement | null>, key: string, show: FileWidget["show"], onState?: (state: WidgetState | undefined) => void): WidgetState | undefined {
  const [state, setState] = useState<WidgetState>();
  /** Counts up as its frame starts anew. */
  const [tries, setTries] = useState(0);
  const latest = useRef({ show, onState });
  latest.current = { show, onState };

  // The frame: started for the widget, and taken away with it. One that failed starts anew, once, when the person has
  // signed in since it started (from another tab: in this one the page loads again). Whatever failed it doesn't matter,
  // and one started signed in never does, so it can't go on starting.
  useEffect(() => {
    let gone = false;
    let failed = false;
    let stop: (() => void) | undefined;
    const signedIn = () => accountNow().status === "signed-in";
    let anew = !signedIn();
    const retry = () => {
      if (gone || !failed || !anew || !signedIn()) return;
      anew = false;
      setTries((n) => n + 1);
    };
    const offAccount = onAccount(retry);
    // Once it has failed it stays so: a frame that can't run its app still "shows" its page, which says why in the
    // sandbox's own words, on white, and the card under it says it better.
    const say = (state: WidgetState | undefined) => {
      if (gone || failed) return;
      failed = state === "failed";
      setState(state);
      latest.current.onState?.(state);
      retry();
    };
    void Promise.all([latest.current.show(), import("../../runtime/sandbox/inline-frames")])
      .then(([{ appId, liveFile, path }, { showFileIn }]) => {
        if (gone) return;
        return showFileIn(box.current!, appId, liveFile, { loaded: (on) => say(on ? "shown" : undefined), fail: (why) => say(why === NOT_DRAWN ? "still" : "failed") }, { path });
      })
      .then(
        (off) => (gone ? off?.() : (stop = off)),
        () => say("failed"),
      );
    return () => {
      gone = true;
      offAccount();
      stop?.();
      latest.current.onState?.(undefined);
    };
  }, [box, key, tries]);
  return state;
}

/** The box a live page is in: seen once it is drawn, and larger inside by as much as it is scaled down (`--k`). */
const liveBox = "bg-popover opacity-0 data-shown:opacity-100 [&_iframe]:block [&_iframe]:border-0 [&_iframe]:w-[calc(100%_/_var(--k))] [&_iframe]:h-[calc(100%_/_var(--k))] [&_iframe]:[transform:scale(var(--k))] [&_iframe]:[transform-origin:0_0]";

/** What `show` names, running in its app, live and only to see, at `scale` of its own size. `of`: its key. `className`: where it is, and how it comes in. One that can't be shown leaves what is under it. */
export function LivePage({ of, show, scale, className, onState }: { of: string; show: FileWidget["show"]; scale: number; className: string; onState?: (state: WidgetState | undefined) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const shown = useLiveFile(box, of, show, onState) === "shown";
  return <div ref={box} aria-hidden className={`${liveBox} ${className}`} style={{ "--k": scale } as CSSProperties} data-shown={shown || undefined} />;
}

function Frame({ widget, onState }: { widget: FileWidget; onState: (key: string, state: WidgetState | undefined) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const shown = useLiveFile(box, widget.key, widget.show, (state) => onState(widget.key, state)) === "shown";

  return /* The card: a file's is the file itself, whose frame is laid over it (.widget-frame); a folder's lists what it holds. */ <div ref={box} className={`${liveBox} widget-frame overflow-hidden rounded-widget absolute [transition:opacity_400ms_ease] [&_iframe]:pointer-events-none`} style={{ "--k": WIDGET_SCALE[widget.size] } as CSSProperties} data-shown={shown || undefined} />;
}

/** `paused`: icons are in hand, so no frame shows till they settle. `onState`: what each widget's card should say under its frame. */
export function FileWidgets({ widgets, paused, onState }: { widgets: FileWidget[]; paused: boolean; onState: (key: string, state: WidgetState | undefined) => void }) {
  const box = useRef<HTMLDivElement>(null);
  // Each frame over its card, wherever that is now: after every render of Home, and when a card or the box they are all in changes
  // size. What moves that box moves them all.
  useLayoutEffect(() => {
    const el = box.current!;
    const slots = widgets.map((w) => document.querySelector<HTMLElement>(`[${WIDGET_SLOT}="${CSS.escape(w.key)}"]`));
    const place = () => {
      const layer = el.getBoundingClientRect();
      // In Home's own pixels: in all tabs it is on its card, scaled down.
      const k = layer.width / el.offsetWidth || 1;
      // Where every card is, before any frame is put over its own: one by one, the page would be laid out again for each.
      const at = slots.map((slot) => slot?.getBoundingClientRect());
      at.forEach((to, i) => {
        const frame = el.children[i] as HTMLElement;
        if (!to || !to.width || paused) return void (frame.hidden = true);
        frame.hidden = false;
        Object.assign(frame.style, { left: `${(to.left - layer.left) / k}px`, top: `${(to.top - layer.top) / k}px`, width: `${to.width / k}px`, height: `${to.height / k}px` });
      });
    };
    place();
    const sizes = new ResizeObserver(place);
    for (const slot of slots) if (slot) sizes.observe(slot);
    sizes.observe(el);
    return () => sizes.disconnect();
  });
  return (
    // The files shown as widgets: each frame over its widget's card, and nothing in it takes a press, so the widget
    // under it opens and moves. The file is drawn small, to be seen whole: its frame is larger than the card by as
    // much as it is scaled down. It comes in over the card's skeleton as a skeleton gives way (.reveal).
    <div ref={box} className="widget-frames absolute inset-0 pointer-events-none" aria-hidden>
      {widgets.map((w) => (
        <Frame key={w.key} widget={w} onState={onState} />
      ))}
    </div>
  );
}
