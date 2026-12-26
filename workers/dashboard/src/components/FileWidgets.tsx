// The files Home shows as widgets (pages/Dashboard.tsx; lib/apps.ts HomePin), themselves: each is the file in its own
// app, read-only, in a frame of its own (lib/sandbox.ts showFileIn), small, so a board or a page is seen whole.
//
// The frames are laid over their widgets' cards, as a page one app shows of another's is laid over its slot (lib/embeds.ts),
// and are not in the cards: a drag reorders Home's icons, and a frame moved in the document starts over. Nothing in
// one takes a press: the widget under it opens the file, and a drag moves it. While icons are in hand the frames are
// out of the way, and each is back over its card once they have settled.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { accountNow, onAccount } from "../lib/cloud";
import type { LiveFile } from "../lib/live-files";
import { showFileIn } from "../lib/sandbox";

/** What a widget's card names its slot by: its icon's key on Home. */
export const WIDGET_SLOT = "data-widget-slot";

/** `shown`: its file is drawn. `failed`: it can't be (its app is gone, the file is, or its app says why). */
export type WidgetState = "shown" | "failed";

export interface FileWidget {
  /** Its icon's key on Home, which its card's slot carries. */
  key: string;
  /** Its size (lib/apps.ts HomePin): a larger one shows the file larger. */
  size: "small" | "medium" | "large";
  /** What the frame runs: the file's app here, and the live file it runs as. Rejects when the file can't be shown. */
  show: () => Promise<{ appId: string; liveFile: LiveFile }>;
}

/** A widget's sizes, as its menu has them (MenuParts.tsx MenuChoices). */
export const WIDGET_SIZES = [
  { value: "small", label: "Small widget", icon: "square" },
  { value: "medium", label: "Medium widget", icon: "rectangular" },
  { value: "large", label: "Large widget", icon: "layout-bottom" },
] as const;

function Frame({ widget, paused, onState }: { widget: FileWidget; paused: boolean; onState: (key: string, state: WidgetState | undefined) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  /** Counts up as its frame starts anew. */
  const [tries, setTries] = useState(0);
  const latest = useRef({ widget, onState });
  latest.current = { widget, onState };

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
      setShown(state === "shown");
      latest.current.onState(latest.current.widget.key, state);
      retry();
    };
    void latest.current.widget
      .show()
      .then(({ appId, liveFile }) => showFileIn(box.current!, appId, liveFile, { loaded: (on) => say(on ? "shown" : undefined), fail: () => say("failed") }))
      .then(
        (off) => (gone ? off() : (stop = off)),
        () => say("failed"),
      );
    return () => {
      gone = true;
      offAccount();
      stop?.();
      latest.current.onState(latest.current.widget.key, undefined);
    };
  }, [widget.key, tries]);

  // Over its card, wherever that is now: after every render of Home, and when the window or the card changes size.
  useLayoutEffect(() => {
    const el = box.current!;
    const slot = document.querySelector<HTMLElement>(`[${WIDGET_SLOT}="${CSS.escape(widget.key)}"]`);
    const place = () => {
      const layer = el.parentElement!.getBoundingClientRect();
      // In Home's own pixels: in all tabs it is on its card, scaled down (AllTabs.tsx).
      const k = layer.width / el.parentElement!.offsetWidth || 1;
      const at = slot?.getBoundingClientRect();
      if (!at || !at.width || paused) return void (el.hidden = true);
      el.hidden = false;
      Object.assign(el.style, { left: `${(at.left - layer.left) / k}px`, top: `${(at.top - layer.top) / k}px`, width: `${at.width / k}px`, height: `${at.height / k}px` });
    };
    place();
    if (!slot) return;
    const sizes = new ResizeObserver(place);
    sizes.observe(slot);
    sizes.observe(el.parentElement!);
    return () => sizes.disconnect();
  });

  return /* The card: a file's is the file itself, whose frame is laid over it (.widget-frame); a folder's lists what it holds. */ <div ref={box} className="widget-frame overflow-hidden rounded-widget bg-popover [--k:0.34] absolute opacity-0 [transition:opacity_400ms_ease] data-[size=medium]:[--k:0.42] [&.widget-frame]:data-[size=large]:[--k:0.5] data-shown:opacity-100 [&_iframe]:block [&_iframe]:w-[calc(100%_/_var(--k))] [&_iframe]:h-[calc(100%_/_var(--k))] [&_iframe]:border-0 [&_iframe]:[transform:scale(var(--k))] [&_iframe]:[transform-origin:0_0] [&_iframe]:pointer-events-none" data-size={widget.size} data-shown={shown || undefined} />;
}

/** `paused`: icons are in hand, so no frame shows till they settle. `onState`: what each widget's card should say under its frame. */
export function FileWidgets({ widgets, paused, onState }: { widgets: FileWidget[]; paused: boolean; onState: (key: string, state: WidgetState | undefined) => void }) {
  return (
    // The files shown as widgets: each frame over its widget's card, and nothing in it takes a press, so the widget
    // under it opens and moves. The file is drawn small, to be seen whole: its frame is larger than the card by as
    // much as it is scaled down. It comes in over the card's skeleton as a skeleton gives way (.reveal).
    <div className="widget-frames absolute inset-0 pointer-events-none" aria-hidden>
      {widgets.map((w) => (
        <Frame key={w.key} widget={w} paused={paused} onState={onState} />
      ))}
    </div>
  );
}
