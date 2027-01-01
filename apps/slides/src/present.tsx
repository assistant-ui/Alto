// Slide renderer with overflow detection and fullscreen presenter with keyboard/click navigation and Wake Lock.
import { Button, cn } from "alto-ui";
import { shortcutKey } from "alto-ui/keys";
import { Markdown } from "alto-ui/markdown";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { HTML_COMMENT, isTitle, titleOf } from "../shared/deck";
import { slideAfter, swallowed } from "./merge";

type HastNode = { type: string; value?: string; children?: HastNode[] };

/** Leaves HTML comments out of drawn slides, keeping comments inside code blocks and code spans. */
const withoutComments = () => (tree: HastNode) => {
  const walk = (node: HastNode) => {
    if (!node.children) return;
    const next: HastNode[] = [];
    for (const child of node.children) {
      if (child.type === "raw" && child.value?.includes("<!--")) {
        const value = child.value.replace(HTML_COMMENT, "");
        if (value.trim()) next.push({ ...child, value });
        continue;
      }
      walk(child);
      next.push(child);
    }
    node.children = next;
  };
  walk(tree);
};
const WITHOUT_COMMENTS = [withoutComments];

/** One slide at whatever width its box has: its type is sized to the box (`cqw`), so it reads the same small and full. */
export function Slide({ text, onOverflow }: { text: string; onOverflow?: (overflows: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const b = box.current;
    const content = body.current;
    if (!onOverflow || !b || !content) return;
    // A code block scrolls inside itself, so its long line never makes the slide wider.
    const cutsCode = () => [...content.querySelectorAll("pre")].some((pre) => pre.scrollWidth > pre.clientWidth);
    const measure = () =>
      onOverflow(b.scrollWidth > b.clientWidth || content.scrollHeight > b.clientHeight + 1 || cutsCode());
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(b);
    observer.observe(content);
    // An image that loads after the slide is drawn makes it longer with no render of its own.
    content.addEventListener("load", measure, true);
    return () => {
      observer.disconnect();
      content.removeEventListener("load", measure, true);
    };
  }, [text, onOverflow]);
  return (
    <div ref={box} className={cn("slide", isTitle(text) && "slide-title")}>
      <div ref={body} className="slide-body">
        <Markdown text={text} asWritten={text.replace(HTML_COMMENT, "")} rehype={WITHOUT_COMMENTS} />
      </div>
    </div>
  );
}

/** The slides, one after another, filling the frame. Arrows, Space, Page Up and Down, Home, End; a tap on the left third goes back. */
export function Present({ slides: heard, start, onExit }: { slides: string[]; start: number; onExit: (at: number) => void }) {
  const [{ slides, at }, setPosition] = useState({ slides: heard, at: start });
  const stage = useRef<HTMLDivElement>(null);
  const last = slides.length - 1;
  const now = Math.min(at, last);
  const text = slides[now] ?? "";
  const go = (to: number) => setPosition({ slides, at: Math.max(0, Math.min(to, last)) });

  // Someone changed the deck: the slide shown stays, whatever its number is now. A code block they haven't closed yet has
  // the slides after it in it: until then the deck stays as it was.
  if (heard !== slides && !swallowed(slides, heard)) setPosition({ slides: heard, at: slideAfter(slides, heard, at) });
  const exit = () => onExit(slideAfter(slides, heard, now));

  // A dialog with the focus: Alto takes it for a place somebody has, and waits with an update that would start the page again.
  // A focused link goes with its slide, or with an edit, and the dialog has the focus again.
  useEffect(() => {
    const box = stage.current!;
    box.focus();
    const back = new MutationObserver(() => document.hasFocus() && document.activeElement === document.body && box.focus());
    back.observe(box, { childList: true, subtree: true });
    return () => back.disconnect();
  }, []);
  // The screen stays on while presenting. The browser may say no (a low battery); presenting goes on without it. It
  // lets go of the lock while the page is hidden, so coming back takes it again.
  useEffect(() => {
    let lock: WakeLockSentinel | undefined;
    let gone = false;
    const request = () => {
      if (document.visibilityState !== "visible" || (lock && !lock.released)) return;
      void navigator.wakeLock
        ?.request("screen")
        .then((l) => (gone ? void l.release() : (lock = l)))
        .catch(() => {});
    };
    request();
    document.addEventListener("visibilitychange", request);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", request);
      void lock?.release();
    };
  }, []);

  // The keys are the document's while presenting: a focused link that goes while the page doesn't have the focus leaves
  // it on the body, and the keys go on once somebody is back.
  const onKeyDown = useEffectEvent((e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // Enter and Space on a link or the Exit button press it.
    if (e.target !== stage.current && e.target !== document.body && (e.key === "Enter" || e.key === " ")) return;
    const to: Record<string, number> = {
      ArrowRight: now + 1,
      ArrowDown: now + 1,
      PageDown: now + 1,
      " ": e.shiftKey ? now - 1 : now + 1,
      Enter: now + 1,
      n: now + 1,
      ArrowLeft: now - 1,
      ArrowUp: now - 1,
      PageUp: now - 1,
      Backspace: now - 1,
      p: now - 1,
      Home: 0,
      End: last,
    };
    const next = to[e.key] ?? (e.shiftKey ? undefined : to[shortcutKey(e)]);
    if (e.key === "Escape") exit();
    else if (next !== undefined) go(next);
    else return;
    e.preventDefault();
  });
  useEffect(() => {
    const listen = (e: KeyboardEvent) => onKeyDown(e);
    document.addEventListener("keydown", listen);
    return () => document.removeEventListener("keydown", listen);
  }, []);

  const press = useRef({ x: 0, y: 0 });
  function onClick(e: MouseEvent<HTMLDivElement>) {
    // A link or a control on the slide does its own thing; a click on the slide itself moves on.
    if ((e.target as Element).closest("a, button, input, select, textarea, summary, label")) return;
    // Chromium can clear the selection before the click that ends a drag. Keyboard clicks have no press to compare.
    const dragged = Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 3;
    if (e.detail > 0 && dragged) return;
    const box = e.currentTarget.getBoundingClientRect();
    go(e.clientX - box.left < box.width / 3 ? now - 1 : now + 1);
  }

  const title = titleOf(text);
  return (
    <div ref={stage} tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center bg-black outline-none" role="dialog" aria-label="Presenting">
      <div className="present-box" onMouseDown={(e) => (press.current = { x: e.clientX, y: e.clientY })} onClick={onClick}>
        <Slide key={now} text={text} />
      </div>
      <p className="sr-only" aria-live="polite">
        Slide {now + 1} of {slides.length}
        {title ? `: ${title}` : ""}
      </p>
      <span aria-hidden className="pointer-events-none absolute right-4 bottom-3 font-mono text-meta text-white/50 tabular-nums mix-blend-difference">
        {now + 1} / {slides.length}
      </span>
      <Button variant="ghost" className="absolute top-2 right-2 h-11 text-white/50 mix-blend-difference hover:bg-white/10 hover:text-white dark:hover:bg-white/10 focus-visible:text-white" onClick={exit}>
        Exit
      </Button>
    </div>
  );
}
