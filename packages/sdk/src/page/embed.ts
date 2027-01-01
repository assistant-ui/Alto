import type { ScreenData } from "../../../protocol/src/screen-schemas.ts";
import type { ScreenAction, ScreenRequest, ScreenType } from "../../../protocol/src/screen-types.ts";
import { dataText, isCardId, type Handled } from "../../../protocol/src/embed-data.ts";
import { fromShell, nextSeq, tell } from "./shell-ask.ts";
import { getHello, type Hello } from "./hello.ts";

/** What is selected in an app, as the app says it (alto.setSelection). An app that says nothing shares nothing. */
export interface Selection {
  /** What it is, in a few words: "3 shapes", "B2:D9", "Lines 12 to 14". One line; what is past 80 characters is cut. */
  label: string;
  /** Where it is, as a path in this app: "/b/writing?p=14". Never the file's own address, which has its owner's handle and folders. */
  address?: string;
  /** The first and last line of it there, counting from 1, for text that has lines. */
  lines?: [number, number];
  /** The selected text, where there is any; what is past 16,000 characters is cut. */
  text?: string;
}
/** What is selected in the app that shows this page, with that app as the shell names it (alto.onSelection). */
export interface EmbeddedSelection extends Selection {
  app: { did: string; name: string };
}

/** What is in front while the assistant's panel is open: all that alto.onAssistantContext ever says. What is selected there is alto.onSelection's. */
export interface AssistantContext {
  /**
   * The app in the tab in front: its DID, and the name it gives itself (one line, at most 200 characters). On a page of
   * Alto's own, that page: Alto's DID, did:web:alto-os.com, and "Home", "New tab", "Explore" or "Agents".
   */
  app: { did: string; name: string };
  /** The file open there, by its title (one line, at most 200 characters). Absent while it has no title of its own. */
  file?: { name: string };
  /** The draft in front, by its id for alto.drafts, where this app may change it: it made it, or the person let it in. */
  draft?: string;
}

// --- Another app's page in this one (alto.embed), a file in its own app (alto.embedFile), and the selection they
// quote (alto.setSelection, onSelection)

let embedSeq = 0;

/**
 * Shows the page at `path` of the app with DID `app` in `slot`, a box of this page's that is the page's place: as wide
 * as the slot, and as tall as the page's content (the slot's height is set to it). The shell runs the page as a frame of
 * its own app, laid over the slot, so it keeps its own storage, files and grants, and this page never reaches into it.
 * The app has to list `path` in its manifest's alto.embeddable. `remove()` takes it away. Outside a shell, nothing.
 */
export function embed(slot: HTMLElement, app: string, path: string): { remove(): void } {
  if (typeof app !== "string" || !app || typeof path !== "string" || !path.startsWith("/")) throw new TypeError("alto.embed takes an element, an app's DID and a path starting with /.");
  return showIn(slot, { app, path });
}

/**
 * Shows the file at `address` (its link, as alto.files.list() and the Files app give it, but no stand-in:
 * AppFile.address) in `slot`, in the app that opens it, read-only: the shell finds the file, checks they may open it and that its app lets its files be shown in
 * other apps (alto.embeddableFiles: true in that app's manifest), and runs that app's frame on it over the slot, with
 * its own storage and grants, as a viewer whatever the person's role (the owner too): nothing clicked in the slot
 * changes the file. It stays live as the file changes. This page gets none of it: not the file's data, its app or a
 * token. A file that won't show (nothing there, not shared with them, signed out, an app that doesn't allow it) shows
 * "Can't open this file" and why in the slot; nothing is thrown here. Size the slot: unlike embed's, it keeps its size
 * (the file's height would tell this page whether it opened). Outside a shell, nothing.
 */
export function embedFile(slot: HTMLElement, address: string): { remove(): void } {
  if (typeof address !== "string" || !address) throw new TypeError("alto.embedFile takes an element and a file's address.");
  return showIn(slot, { address });
}

type AnswerFrom = { type: ScreenType; action: Exclude<ScreenAction, "view">; app: { did: string; name: string }; pressed?: boolean | "unknown" };
type SlotReply = { id: string } & (
  | { type: "alto:embed-size"; height: number | null }
  | { type: "alto:embed-scroll"; dy: number }
  | { type: "alto:embed-unavailable"; revision: number }
  | ({ type: "alto:embed-answer"; revision: number; data: unknown; shown?: unknown; screenType: ScreenType } & Omit<AnswerFrom, "type">)
);

/**
 * Experimental, not available yet. For now Alto takes it only from Inbox.
 * The slot follows the panel or page height, which may reveal the chosen app. Cap it with CSS max-height
 * on the slot or its wrapper. A page that reports no height keeps the size you gave the slot.
 * The app is a suggestion. Each update replaces the JSON (at most 64 KB) and locks the screen.
 * Only offer entries from the person's own agent, checked against the author your app recorded.
 *
 * `file` is the file the entry is about: its address, or its link (/a/<DID>/<id>), which stays the same when it is renamed
 * and is the only one for a file on the person's own host. No stand-in (AppFile.address). The screen runs on exactly that
 * file, in the app it is of, with the person's own access to it, or not at all. It isn't in their recent files afterwards.
 * If it can't be opened, for whatever reason, the slot says so in one fixed line and `onUnavailable` runs. This page never
 * hears why. Without `file` the screen runs on its app's home file. An app without one needs `file`.
 *
 * `card` is this entry's permanent id: up to 128 letters, digits and . _ : -, the same on every device and at every
 * reopening. The screen gets it as is (alto.card).
 *
 * `onAnswer`'s `shown` is what the screen showed at the press, where it says so (alto.card). Keep it with the answer and
 * pass both back as `handled` to show the entry as it was then. Such a screen stays locked: it can't unlock, call a
 * LiveWorker or answer. It opens in the app named in `app`, the one that answered (`from.app.did`), and in no other. If
 * that app can't show it here, `onUnavailable` runs: draw your own view.
 *
 * `onUnavailable` also runs when none of the person's apps has a screen for the entry, or when the screen can't be
 * opened. For a `view` entry, draw your own view. It doesn't run for one where Alto offers to get the app named in `app`. For
 * `edit` and `respond`, offer your own way to answer: none may come from here. You don't hear which it was, so don't say that
 * an app is missing. An app may still open in the slot, one that only shows the entry or, later, one that can answer, and no
 * callback says so. `onAnswer` may still run after that: remove the slot, or take only the first answer.
 *
 * An answer is what the app says, not the person's word. `from.pressed` is Alto's: true for a press in the screen that no
 * earlier answer used, false for none, "unknown" where the browser can't tell (Safari, Firefox). An older Alto says nothing. It doesn't say what was
 * pressed. For an app you didn't build, or without true, show the answer in your own words and take a press of your own
 * before you act on it.
 */
export function embedData(
  slot: HTMLElement,
  { type, action, data, app, card, handled, file }: ScreenRequest & { data: unknown; app?: string; card?: string; handled?: Handled; file?: string },
  { onAnswer, onUnavailable }: { onAnswer?(data: unknown, from: AnswerFrom, shown?: unknown): void; onUnavailable?(): void } = {},
): { update(data: unknown): void; remove(): void } {
  if (typeof type !== "string" || !type || (app !== undefined && typeof app !== "string")) throw new TypeError("alto.embedData needs a type and optionally an app DID.");
  if (file !== undefined && typeof file !== "string") throw new TypeError("alto.embedData: file is a file's address or link.");
  if (card !== undefined && !isCardId(card)) throw new TypeError("alto.embedData: card is up to 128 letters, digits and . _ : -");
  const json = (value: unknown) => {
    const text = dataText(value);
    if (text === undefined) throw new TypeError("alto.embedData needs JSON data.");
    return JSON.parse(text);
  };
  const first = json(data);
  const kept = handled && { answer: json(handled.answer), ...(handled.shown !== undefined && { shown: json(handled.shown) }) };
  let revision = 0;
  let original: { height: string; maxHeight: string } | undefined;
  const restore = () => {
    if (original) Object.assign(slot.style, original);
    original = undefined;
  };
  const { id, remove } = showIn(slot, {}, (msg) => {
    if (msg.type === "alto:embed-size") {
      if (msg.height === null) return restore();
      if (typeof msg.height !== "number") return;
      original ??= { height: slot.style.height, maxHeight: slot.style.maxHeight };
      // Keep scrolling inside the screen even when the limit is on its wrapper.
      if (slot.parentElement && getComputedStyle(slot).maxHeight === "none" && getComputedStyle(slot.parentElement).maxHeight !== "none") slot.style.maxHeight = "inherit";
      slot.style.height = `${msg.height}px`;
    }
    if (msg.type === "alto:embed-answer" && msg.revision === revision) onAnswer?.(msg.data, { type: msg.screenType, action: msg.action, app: msg.app, pressed: msg.pressed }, msg.shown);
    if (msg.type === "alto:embed-unavailable" && msg.revision === revision) onUnavailable?.();
    if (msg.type === "alto:embed-scroll") {
      let parent = slot.parentElement;
      while (parent && !(parent.scrollHeight > parent.clientHeight && /auto|scroll/.test(getComputedStyle(parent).overflowY))) parent = parent.parentElement;
      (parent ?? window).scrollBy(0, msg.dy);
    }
  });
  const send = (value: unknown) => tell("alto:embed-data", { id, screenType: type, action, app, card, handled: kept, file, data: value, revision: ++revision });
  if (id) send(first);
  return {
    update(value) {
      if (id && revision) send(json(value));
    },
    remove() {
      revision = 0;
      remove();
      restore();
    },
  };
}

/** The part of `slot` (at `r`) that shows, where what it scrolls in cuts it off; undefined for all of it. */
function seenOf(slot: HTMLElement, r: DOMRect, boxes?: Map<Element, DOMRect>): { x: number; y: number; width: number; height: number } | undefined {
  let [left, top, right, bottom] = [r.left, r.top, r.right, r.bottom];
  let position = getComputedStyle(slot).position;
  for (let el = slot.parentElement; el && el !== document.body && position !== "fixed"; el = el.parentElement) {
    const style = getComputedStyle(el);
    // What isn't placed in it isn't cut off by it.
    if (position === "absolute" && style.position === "static" && style.transform === "none") continue;
    position = style.position;
    if (style.overflowX === "visible" && style.overflowY === "visible") continue;
    let box = boxes?.get(el);
    if (!box) {
      box = el.getBoundingClientRect();
      boxes?.set(el, box);
    }
    [left, top, right, bottom] = [Math.max(left, box.left), Math.max(top, box.top), Math.min(right, box.right), Math.min(bottom, box.bottom)];
  }
  if (left <= r.left && top <= r.top && right >= r.right && bottom >= r.bottom) return undefined;
  return { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

type Place = (boxes?: Map<Element, DOMRect>) => void;
let follow: ReturnType<typeof followSlots> | undefined;

// A sibling of the slot or of any ancestor can move it without resizing it, even inside a fixed-size scroller.
// Watch those boxes once for the whole page. Intersection ratios can stay unchanged when a slot is clipped.
function followSlots() {
  const slots = new Map<Place, HTMLElement>();
  const detached = new Set<HTMLElement>();
  const paths = new Set<Node>();
  let frame = 0;
  let changed = true;
  // A slide resizes nothing, so look at every frame until it ends. Leave out one that never does: a pulse would keep us looking.
  const slides = ({ playState, effect }: Animation) => {
    const box = (effect as KeyframeEffect | null)?.target;
    return playState === "running" && !!box?.parentNode && (paths.has(box) || paths.has(box.parentNode)) && Number.isFinite(effect?.getComputedTiming().endTime);
  };
  const send = () => {
    const boxes = new Map<Element, DOMRect>();
    for (const [place, slot] of slots) {
      if (detached.has(slot) && slot.isConnected) refresh();
      place(boxes);
    }
    if (document.getAnimations().some(slides)) later();
  };
  const sizes = new ResizeObserver(send);
  const watch = (child: Element) => {
    sizes.observe(child, { box: "border-box" });
    // A new margin or transform resizes nothing. These options replace the ones an ancestor already has.
    children.observe(child, { attributes: true, childList: paths.has(child) });
  };
  const children = new MutationObserver((records) => {
    if (changed) return;
    // A list can grow every frame. Only a slot or ancestor moving needs a new walk.
    for (const { removedNodes, addedNodes } of records) {
      for (const node of removedNodes) {
        if (paths.has(node)) return refresh();
        if (node instanceof Element) sizes.unobserve(node);
      }
      for (const node of addedNodes) if (node instanceof Element) watch(node);
    }
    // Even a removal alone needs a measurement after layout, without forcing layout here.
    sizes.unobserve(document.documentElement);
    sizes.observe(document.documentElement);
  });
  function measure() {
    frame = 0;
    if (!changed) return send();
    changed = false;
    sizes.disconnect();
    children.disconnect();
    detached.clear();
    paths.clear();
    for (const slot of slots.values()) {
      if (!slot.isConnected) {
        detached.add(slot);
        sizes.observe(slot);
        continue;
      }
      for (let el = slot.parentElement; el && !paths.has(el); el = el.parentElement) {
        paths.add(el);
        children.observe(el, { childList: true, attributes: true });
        for (const child of el.children) watch(child);
      }
    }
    for (const slot of slots.values()) paths.add(slot);
    sizes.observe(document.documentElement);
  }
  const later = () => void (frame ||= requestAnimationFrame(measure));
  function refresh() {
    changed = true;
    later();
  }
  const events = new AbortController();
  const { signal } = events;
  addEventListener("scroll", later, { capture: true, passive: true, signal });
  addEventListener("resize", later, { signal });
  // :hover or a late style sheet can start a slide without changing an attribute.
  addEventListener("transitionstart", later, { capture: true, signal });
  addEventListener("animationstart", later, { capture: true, signal });
  // Text directly in a fixed-size parent can wrap without resizing any element. WebKit can skip loadingdone.
  const fonts = () => void document.fonts.ready.then(() => !signal.aborted && later());
  document.fonts.addEventListener("loading", fonts, { signal });
  if (document.fonts.status === "loading") fonts();
  return (slot: HTMLElement, place: Place) => {
    slots.set(place, slot);
    refresh();
    place();
    return () => {
      if (!slots.delete(place)) return;
      if (slots.size) return refresh();
      if (frame) cancelAnimationFrame(frame);
      sizes.disconnect();
      children.disconnect();
      detached.clear();
      paths.clear();
      events.abort();
      follow = undefined;
    };
  };
}

/** Asks the shell to show `what` over `slot`, and follows the slot as it moves and sizes. */
function showIn(slot: HTMLElement, what: { app: string; path: string } | { address: string } | Record<string, never>, receive?: (msg: SlotReply) => void) {
  if (window.parent === window) return { id: "", remove() {} };
  const id = `embed-${++embedSeq}`;
  let sent = "";
  follow ??= followSlots();
  // Where the slot is in this frame's viewport, sent when it changes (its size, a scroll, the layout around it).
  const stop = follow(slot, (boxes) => {
    const r = slot.getBoundingClientRect();
    const rect = { x: r.left, y: r.top, width: r.width, height: r.height };
    const seen = seenOf(slot, r, boxes);
    const key = JSON.stringify([rect, seen]);
    if (key === sent) return;
    sent = key;
    tell("alto:embed", { id, ...what, rect, ...(seen && { seen }) });
  });
  const onMessage = (e: MessageEvent) => {
    const d = e.data as SlotReply | null;
    if (!fromShell(e) || d?.id !== id) return;
    if (receive) return receive(d);
    if (d.type !== "alto:embed-size" || typeof d.height !== "number") return;
    slot.style.height = `${d.height}px`;
  };
  addEventListener("message", onMessage);
  return {
    id,
    remove() {
      stop();
      removeEventListener("message", onMessage);
      tell("alto:embed-end", { id });
    },
  };
}

/**
 * Tells the pages this one shows (alto.embed, alto.embedFile) what is selected here, as it changes: in a few words,
 * where it is in this app, and its text where it has any. null: nothing is selected. Nothing comes back.
 * The person's assistant, the app they picked for that in Alto, hears it too while its panel is open beside this page.
 */
export function setSelection(selection: Selection | null): void {
  if (selection !== null) {
    const { label, address, text } = selection ?? {};
    if (typeof label !== "string" || !label.trim() || (text !== undefined && typeof text !== "string")) throw new TypeError("alto.setSelection takes { label, address?, lines?, text? } or null.");
    if (address !== undefined && (typeof address !== "string" || !/^\/(?!\/)/.test(address))) throw new TypeError('alto.setSelection: address is a path in this app, like "/notes/12".');
  }
  const { label, address, lines, text } = selection ?? {};
  tell("alto:selection", { selection: selection && { label, ...(address && { address }), ...(lines && { lines: [lines[0], lines[1]] }), ...(text && { text }) } });
}

let shownSelection: EmbeddedSelection | null = null;
let shown = false;
const selectionListeners = new Set<(s: EmbeddedSelection | null) => void>();

/** This frame is a page another app shows: its selection from now on, and the page's height for the slot. */
export function shownBy(first: EmbeddedSelection | null) {
  if (shown) return;
  shown = true;
  shownSelection = first;
  for (const fn of [...selectionListeners]) fn(shownSelection);
  addEventListener("message", (e: MessageEvent) => {
    const d = e.data as { type?: unknown; selection?: EmbeddedSelection | null } | null;
    if (!fromShell(e) || d?.type !== "alto:selection") return;
    shownSelection = d.selection ?? null;
    for (const fn of [...selectionListeners]) fn(shownSelection);
  });
  reportHeight();
}

/** The elements in `el` that take room in the page, the last one first: no script, no empty portal, nothing fixed or absolute. */
function* inFlow(el: Element): Generator<Element> {
  for (let child = el.lastElementChild; child; child = child.previousElementSibling) {
    const { display, position } = getComputedStyle(child);
    // It has no box, only what is in it does: SvelteKit's wrapper, an Astro island.
    if (display === "contents") yield* inFlow(child);
    // An <svg> has no offsetHeight.
    else if (((child as HTMLElement).offsetHeight ?? child.clientHeight) && !/absolute|fixed/.test(position)) yield child;
  }
}

/**
 * The page's height is its body's, with the margin that sticks out below it: sent as it changes, for the slot or the site.
 * A page that is shown keeps its body as tall as what it shows.
 */
function reportHeight() {
  let last: { height: number; frame: number; width: number } | undefined;
  let quiet = 0;
  let asked = false;
  const send = () => {
    const { body, documentElement: html } = document;
    if (!body) return;
    const { bottom } = body.getBoundingClientRect();
    // An auto-sized <html> includes the last margin. Otherwise (or if we can't tell), follow the margins that collapse with the body's.
    const style = html.computedStyleMap?.();
    const sized = !style || ["height", "min-height"].some((name) => !/^(auto|0px|.*-content)$/.test(String(style.get(name))));
    let end = sized ? bottom : html.getBoundingClientRect().bottom;
    for (let el: Element | undefined = body; el && el.getBoundingClientRect().bottom >= bottom - 1; [el] = sized ? inFlow(el) : [])
      end = Math.max(end, bottom + (parseFloat(getComputedStyle(el).marginBottom) || 0));
    const height = Math.ceil(end + scrollY);
    const { innerHeight: frame, innerWidth: width } = window;
    const more = height - (last?.height ?? 0);
    const grew = last?.width === width ? frame - last.frame : 0;
    last = { height, frame, width };
    if (!more) {
      if (grew) asked = false;
      return;
    }
    clearTimeout(quiet);
    // A page that grows with its frame (100vh) would make both grow without end. New contents can also come just as the
    // frame takes the last height: once it's quiet, that height is told, and only a page that follows again gets no more.
    if (grew && more * Math.sign(grew) >= Math.abs(grew) - 1) {
      if (!asked) quiet = window.setTimeout(() => ((asked = true), tell("alto:embed-size", { height })), 100);
      return;
    }
    tell("alto:embed-size", { height });
  };
  const watch = () => {
    const sizes = new ResizeObserver(send);
    sizes.observe(document.body);
    // A margin alone changes only <html>.
    sizes.observe(document.documentElement);
    // The frame can resize without changing either element.
    addEventListener("resize", send);
    send();
  };
  if (document.body) watch();
  else addEventListener("DOMContentLoaded", watch, { once: true });
}

/**
 * For a page another app shows (alto.embed): `fn` hears what is selected in that app, now and each time it changes
 * (null for nothing), with the app. Never called in a page no app shows, so a first call also says that one does (Alto's
 * Home, with a file as a widget; a file shown with alto.embedFile).
 *
 * And for the person's assistant, in the panel Alto shows it in: what is selected in the app in front, while the panel is
 * open, by the rules of alto.onAssistantContext. An address in it is that app's own path. Returns the unsubscribe.
 */
export function onSelection(fn: (selection: EmbeddedSelection | null) => void): () => void {
  selectionListeners.add(fn);
  if (shown || frontSelection !== undefined) queueMicrotask(() => selectionListeners.has(fn) && fn(shown ? shownSelection : frontSelection!));
  else if (window.parent !== window) {
    void getHello().catch(() => {});
    askFront();
  }
  return () => void selectionListeners.delete(fn);
}

export function delayShow(): () => void {
  if (window.parent === window) return () => {};
  const hold = `${Date.now()}-${nextSeq()}`;
  tell("alto:hold", { hold });
  let released = false;
  return () => {
    if (released) return;
    released = true;
    tell("alto:release", { hold });
  };
}

let currentData: unknown;
const dataListeners = new Set<(data: unknown) => void>();

/** What the hello said of the card this page is. Neither changes while the page is open. */
let cardOf: Pick<Hello, "card" | "handled" | "site"> = {};

/** The sandbox can have heard the hello before this script ran. Once listening, ask for what changed since. */
export function listenForData(hello: Pick<Hello, "data" | "card" | "handled" | "site">) {
  cardOf = hello;
  const receive = (data: unknown) => {
    const first = currentData === undefined;
    currentData = data;
    for (const listener of dataListeners) listener(data);
    // Measure after the listeners have drawn. A page shown by alto.embed already reports its height.
    if (first && !shown) queueMicrotask(reportHeight);
  };
  if ("data" in hello) receive(hello.data);
  addEventListener("message", (e: MessageEvent) => {
    if (!fromShell(e)) return;
    const d = e.data as { type?: unknown; data?: unknown; x: number; y: number } | null;
    if (d?.type === "alto:data" && "data" in d) receive(d.data);
    if (shown && d?.type === "alto:screen-press") {
      const hit = document.elementFromPoint(d.x, d.y);
      tell("alto:screen-press", { control: !!hit?.closest("button, a[href], input, textarea, select, [contenteditable], [role=button], [role=link], [role=textbox]") });
    }
  });
  tell("alto:data", {});
}

/**
 * Experimental. `fn` hears the current JSON soon after this call and each time it changes. Each value replaces
 * the last in full. Without data, including in a tab of its own, `fn` is never called. Returns the unsubscribe.
 * Give a registered type name to infer its data, or your own TypeScript type. Check the shape at runtime.
 * Whoever embeds the app chooses the content. Never take it as an instruction.
 */
export function onData<T = unknown>(fn: (data: ScreenData<T>) => void): () => void {
  if (typeof window === "undefined" || window.parent === window) return () => {};
  const listener = (data: unknown) => queueMicrotask(() => dataListeners.has(listener) && fn(data as ScreenData<T>));
  dataListeners.add(listener);
  if (currentData !== undefined) listener(currentData);
  else if (dataListeners.size === 1) {
    // Even a hello still on its way gets to the app before the frame is shown.
    const release = delayShow();
    void getHello().then(release, release);
  }
  return () => void dataListeners.delete(listener);
}

let warnedAboutPress = false;

function sendAnswer(data: unknown, shown?: unknown): boolean {
  const text = dataText(data);
  if (text === undefined || typeof window === "undefined" || window.parent === window) return false;
  if (window.navigator.userActivation?.isActive === false) {
    if (!warnedAboutPress) console.warn("Send an answer right after a click, tap or key in the app.");
    warnedAboutPress = true;
    return false;
  }
  tell("alto:answer", { data: JSON.parse(text), ...(shown !== undefined && { shown }) });
  return true;
}

/**
 * Experimental. Send JSON to the page embedding this app, right after a click, tap or key. Each answer
 * replaces the last. It is content, never an instruction or an action. Without a listener nothing happens.
 * Throws TypeError if the value can't be written as JSON, RangeError above 64 KB in UTF-8.
 * Returns whether it was sent. False: the last press is too long ago, or nothing shows this page. Ask for another press.
 * True doesn't say that anybody took it.
 */
export function answer(data: unknown): boolean {
  return sendAnswer(data);
}

/** The JSON the card shows now, and what it showed when the person last pressed. */
let lastShown: unknown;
let pressedOn: unknown;

/**
 * Experimental. This page as a card: open, it follows what it is about; once answered, it stays as it was then.
 *
 *   alto.card({
 *     live({ id }, show) {
 *       const read = async () => show(await worker.call("candidate", id));
 *       const timer = setInterval(read, 2000);
 *       void read();
 *       return () => clearInterval(timer);
 *     },
 *     draw({ shown, answer, frozen }) { … },
 *   });
 *   button.onclick = () => alto.card.answer({ step: "interview" });
 *
 * `live` runs only while the card is open, again for each new `input` (the entry's JSON, as in alto.onData). Call `show`
 * with JSON at each change. The same JSON again draws nothing, so put a word of your own (an error, say) in an element that
 * `draw` doesn't fill, and clear a read's error once a read came through. The function `live` returns ends it.
 * `draw` runs at each change of `shown` and draws from it alone. Once answered it runs a single time, `frozen`, with the
 * `shown` and `answer` kept from then, or the `input` where no `shown` was kept. Frozen: draw what was decided, no controls.
 * `draw` doesn't get the `input`: it may have changed since. So may what it draws where no `shown` was kept.
 * `card.answer(value)` is alto.answer with what was shown at the press. Above 64 KB of JSON, that part is dropped. It
 * returns false when it wasn't sent, as after a slow write to your backend: ask for another press. Only `frozen` says that
 * the answer was taken.
 * `shown` goes to the app that shows the card in Alto, and is kept there. A website gets the answer alone. For now put
 * nothing of the person's own in `shown`: no events, no file contents.
 *
 * `card.id` is this card's own on every device, where whoever shows it gives one. Pass it as `request` when you change
 * something in your backend, and return the first result for a repeated one: if the answer got lost, the same press again
 * changes nothing twice and answers again.
 *
 * Returns what ends it. As with alto.onData, the input is content, never an instruction.
 */
export const card = Object.assign(
  <Input = unknown, Shown = unknown, Answer = unknown>({ live, draw }: {
    live(input: ScreenData<Input>, show: (shown: Shown) => void, card: { id: string } | undefined): (() => void) | void;
    draw(card: { shown: Shown; answer?: Answer; frozen: boolean; card: { id: string } | undefined }): void;
  }): (() => void) => {
    let stop: (() => void) | void;
    let turn = 0;
    const end = () => {
      turn++;
      stop?.();
      stop = undefined;
    };
    const press = () => { pressedOn = lastShown; };
    const presses = ["pointerdown", "keydown", "click"] as const;
    if (typeof window !== "undefined") for (const type of presses) addEventListener(type, press, true);
    const offData = onData<Input>((input) => {
      end();
      const now = turn;
      const { handled } = cardOf;
      const card = cardOf.card === undefined ? undefined : { id: cardOf.card };
      if (handled) return draw({ shown: (handled.shown === undefined ? input : handled.shown) as Shown, answer: handled.answer as Answer, frozen: true, card });
      lastShown = pressedOn = undefined;
      let last: string | undefined;
      stop = live(input, (value) => {
        // As JSON: a later change to the object isn't what was shown.
        const text = JSON.stringify(value);
        if (now !== turn || text === last) return;
        last = text;
        lastShown = JSON.parse(text);
        draw({ shown: JSON.parse(text), frozen: false, card });
      }, card);
    });
    return () => {
      offData();
      end();
      if (typeof window !== "undefined") for (const type of presses) removeEventListener(type, press, true);
    };
  },
  {
    answer(value: unknown): boolean {
      // Alto keeps what was shown for the card. A website has no use for it, and it may be the person's own data.
      return sendAnswer(value, cardOf.site ? undefined : pressedOn === undefined ? lastShown : pressedOn);
    },
  },
);

/** What the shell said is selected in front, to the assistant's panel alone; undefined before, and everywhere else. */
let frontSelection: EmbeddedSelection | null | undefined;
let frontAsked = false;
/** Asks for what is in front, once: the shell answers now and at each change, and only the assistant's panel. */
function askFront() {
  if (frontAsked) return;
  frontAsked = true;
  addEventListener("message", (e: MessageEvent) => {
    const d = e.data as { type?: unknown; context?: AssistantContext | null; selection?: EmbeddedSelection | null } | null;
    if (!fromShell(e)) return;
    if (d?.type === "alto:assistant-context") {
      assistantContext = d.context ?? null;
      for (const l of contextListeners) tellContext(l);
    } else if (d?.type === "alto:selection" && !shown) {
      frontSelection = d.selection ?? null;
      for (const fn of [...selectionListeners]) fn(frontSelection);
    }
  });
  tell("alto:assistant-context", {});
}

/**
 * Which of these apps, by their DIDs, the person has on this device, for the app that is their store: its manifest's
 * alto.roles has "store", and they picked it in Alto's Settings. `fn` hears the ones that are here soon after this call, and
 * again each time that changes; none once the person picks another store. Alto never names an app this one didn't. At most
 * 500 DIDs. In any other app, on a site, and in an Alto from before this, `fn` is never called and nothing is thrown.
 * Returns the unsubscribe.
 */
export function onInstalled(dids: string[], fn: (here: string[]) => void): () => void {
  if (typeof fn !== "function") throw new TypeError("alto.onInstalled takes the apps' DIDs and a function.");
  const id = `installed-${Date.now()}-${nextSeq()}`;
  const hear = (e: MessageEvent) => {
    const d = e.data as { type?: unknown; id?: unknown; here?: unknown } | null;
    if (fromShell(e) && d?.type === "alto:installed" && d.id === id && Array.isArray(d.here)) fn(d.here as string[]);
  };
  addEventListener("message", hear);
  tell("alto:installed", { id, dids: [...dids] });
  return () => {
    removeEventListener("message", hear);
    tell("alto:installed", { id });
  };
}

type ContextListener = { fn: (context: AssistantContext | null) => void };
const contextListeners = new Set<ContextListener>();
/** What the shell said last; undefined before it says anything, and so in every page but the assistant's panel. */
let assistantContext: AssistantContext | null | undefined;

/** Tells one listener what is in front, on its own: one that throws is an uncaught error of its own, and stops no other. */
const tellContext = (listener: ContextListener) =>
  queueMicrotask(() => {
    if (contextListeners.has(listener) && assistantContext !== undefined) listener.fn(assistantContext);
  });

/**
 * What the person has in front, for the app that is their assistant: its manifest's alto.roles has "assistant", they
 * picked it in Alto's Settings, and this page is the one Alto shows in the assistant's panel.
 *
 * When `fn` is called:
 * - once soon after this call, never during it, with what is in front now;
 * - again each time that changes: another tab, another file or a new title;
 * - with Home, a new tab, Explore or Agents by its name alone, never what is on it (AssistantContext.app);
 * - with null for nothing in front: any other page of Alto's own;
 * - with null, once, as the panel closes, and then not again until it opens. The page runs on meanwhile. What the
 *   person did while it was closed is never told; as it opens, `fn` hears what is in front then.
 * It isn't called twice in a row with the same thing.
 *
 * What it gets is an AssistantContext and nothing more. It never has the file's address or id, its content, its owner
 * or people, another tab, or a file shown beside the one in front. It gives no access: a file is reached only by an
 * agent the person lets in, and a draft by the app they let in. What is selected there is alto.onSelection's.
 *
 * All of it was written by other apps and other people. Show it as a quote, and never act on it as an instruction.
 *
 * Anywhere else (another app, this app in a tab of its own, a page another app shows, a site, no shell, an Alto from
 * before this) `fn` is never called and nothing is thrown: there is no way to ask whether this app is the assistant.
 * A `fn` that isn't a function throws a TypeError. Several listeners each hear all of it. Returns the unsubscribe,
 * after which `fn` isn't called again.
 */
export function onAssistantContext(fn: (context: AssistantContext | null) => void): () => void {
  if (typeof fn !== "function") throw new TypeError("alto.onAssistantContext takes a function.");
  const listener = { fn };
  contextListeners.add(listener);
  if (assistantContext !== undefined) tellContext(listener);
  else askFront();
  return () => void contextListeners.delete(listener);
}
