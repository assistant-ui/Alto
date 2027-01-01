import { readAnswer, screenType, screenTypes, type ScreenAction, type ScreenType } from "../../protocol/src/screen-types.ts";
import { namedScreen } from "../../app-bundle/src/swbn/manifest.ts";
import { dataText, isCardId, type Handled } from "../../protocol/src/embed-data.ts";
import { cleanText } from "../../protocol/src/shown-name.ts";
import type { EmbedOf, EmbedShell, ScreenApp } from "./embeds.ts";

/** Experimental. listApps may use summaries. getApp reads the install again before any data goes to it.
 * Both must offer only apps this host trusts for screens. */
export type ScreenHost<App extends ScreenApp = ScreenApp, Loaded extends App = App> = {
  listApps(): Promise<readonly App[]>;
  getApp(id: string): Promise<Loaded | undefined>;
  onAppsChanged(fn: () => void): () => void;
  invalidateApps?(): void;
  maker(app: App): string;
  /** Undefined until known, null for a local account. Notify on sign-out and account switches. */
  personNow(): string | null | undefined;
  /** The file at an address, for the person here, and the app that opens it, ready to run. Undefined for every other case alike:
   * nothing there, not theirs to open, no answer, an app this host doesn't trust for screens. Bring its app here if needed.
   * `theirs`: somebody else owns it. */
  fileAt?(address: string): Promise<{ app: Loaded; file: string; theirs: boolean } | undefined>;
  signOutUnderWay(): boolean;
  onAccount(fn: () => void): () => void;
  /** Opaque, scoped by person, showing app, type and action. Omit the value to forget. */
  chosen(key: string): string | undefined;
  chooseScreen(key: string, value?: string): void;
  onChoiceChanged(fn: () => void): () => void;
  open(app: Loaded, current: () => boolean, file?: string): void;
  /** The person pressed to use this app, as good as a press in it. */
  used?(app: Loaded): void;
  /** Whether an edit or respond screen of this app opens unlocked: the first press in it reaches the app. An answer counts only
   * once the screen has stood still for a moment. Say yes only where your host gives the app no more than a viewer's calls, and
   * the page around it acts on this app's answers by itself. Otherwise a press unlocks it first. */
  unlocked?(app: Loaded): boolean;
  offer?(did: string): { name: string; get(): void } | undefined;
  warn(id: string, message: string): void;
  count?(event: "screen-press/control" | "screen-press/other"): void;
  /** Pin this build, and run exactly embed.screen.file where it names one. Cap every viewer call in the host, to the methods the screen's manifest lists. Drop an edit's alto:answer without a press known to be in its frame.
   * With embed.screen.handled, refuse every call and give the frame no file. Say `pressed` of an alto:answer only for a press
   * the host itself knows was in its frame, once for each press, and "unknown" where it can't tell. */
  mount: EmbedShell<Loaded>["mount"];
};

const installKey = (a: ScreenApp) => JSON.stringify([a.bundleId, a.id, a.install ?? a.addedAt]);
const nameOf = (a: { name: string }) => cleanText(a.name, 40) ?? "This app";
const warned = new Set<string>();

function json(value: unknown) {
  try {
    const text = dataText(value);
    if (text !== undefined) return JSON.parse(text) as unknown;
  } catch {
    // Untrusted messages, including values the SDK would refuse.
  }
}

// The shell's kit metrics, scoped to the slot. A host needs neither Tailwind nor the kit stylesheet.
function styleSlot(box: HTMLElement) {
  box.classList.add("alto-screen");
  if (document.head.querySelector("style[data-alto-screen]")) return;
  const style = document.createElement("style");
  style.dataset.altoScreen = "";
  style.textContent = `
.alto-screen {
  --ink: var(--kit-ink, light-dark(#171717, #f3f3f3));
  --sub: var(--kit-ink-2, light-dark(#666, #b0b0b0));
  z-index: 10; overflow: hidden; background: var(--kit-surface, light-dark(white, #262626)); color: var(--ink);
  font: 13px/1.5 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif;
  -webkit-font-smoothing: antialiased;
}
.alto-screen, .alto-screen * { box-sizing: border-box }
.alto-screen button { margin: 0; cursor: pointer; font: inherit; color: inherit; border: 0; border-radius: 9999px; background: transparent; padding: 0 }
.alto-screen .as-quiet { display: inline-flex; align-items: center; height: 28px; padding: 0 10px; border: 1px solid transparent; color: var(--sub) }
@media (hover: hover) {
  .alto-screen .as-quiet:hover { background: var(--hover, var(--kit-hover, #0000000d)); color: var(--fg, var(--ink)) }
}
.alto-screen .as-line { display: flex; align-items: center; height: 28px; gap: 6px; padding: 0 8px; font-size: 12px; white-space: nowrap }
.alto-screen .as-launch { flex: 1; min-width: 48px; max-width: max-content; gap: 6px; margin: 0 -6px; padding: 0 6px; border-width: 0 }
.alto-screen .as-launch:focus-visible, .alto-screen .as-cover:focus-visible { outline-style: solid; outline-width: 2px; outline-offset: -2px }
.alto-screen .as-tile { display: grid; place-items: center; overflow: hidden; flex: none; width: 18px; height: 18px; border-radius: 22% }
.alto-screen .as-tile img { width: 100%; height: 100%; object-fit: cover }
.alto-screen .as-letter { background: oklch(.62 .11 255); color: white; font-size: 7.56px; font-weight: 450; letter-spacing: -.02em }
.alto-screen .as-name, .alto-screen .as-maker { overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
.alto-screen .as-launch .as-name { font-weight: 500; color: var(--ink) }
.alto-screen .as-maker { color: var(--sub); margin-right: auto }
.alto-screen .as-theirs { flex: none }
.alto-screen .as-status { min-width: 72px; text-align: right; color: var(--sub) }
.alto-screen .as-says { gap: 4px; background: color-mix(in srgb, #2f6fed 16%, transparent) }
.alto-screen .as-says .as-maker { display: none }
.alto-screen .as-says .as-status { margin-left: auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--ink); font-weight: 500 }
.alto-screen .as-line { container-type: inline-size }
@container (max-width: 340px) {
  .alto-screen .as-says .as-tile { display: none }
  .alto-screen .as-says > .as-quiet:last-child { padding: 0 4px }
}
.alto-screen .as-body { position: absolute; inset: 28px 0 0; overflow: hidden }
.alto-screen .as-pages, .alto-screen .as-frame, .alto-screen .as-cover { position: absolute; inset: 0 }
.alto-screen .as-pages, .alto-screen .as-cover { overflow-y: auto }
.alto-screen iframe { display: block; width: 100%; height: 100%; border: none; background: transparent }
.alto-screen .as-cover { width: 100%; height: 100%; border-radius: 0; scrollbar-width: none }
.alto-screen .as-cover span { display: block }
.alto-screen .as-panel-scroll { height: 100%; overflow: auto }
.alto-screen .as-panel { padding: 12px; overflow-wrap: anywhere }
.alto-screen .as-panel > :not(:last-child) { margin-bottom: 8px }
.alto-screen .as-question { font-weight: 500 }
.alto-screen .as-pick { display: inline-flex; flex: none; align-items: center; justify-content: center; gap: 6px; max-width: 100%; height: auto; min-height: 32px; padding: 6px 16px; font-weight: 450; line-height: 18px; background: var(--fill, color-mix(in srgb, var(--ink) 4.5%, transparent)); white-space: nowrap }
.alto-screen .as-pick:hover { box-shadow: inset 0 0 0 100vmax var(--hover, var(--kit-hover, #0000000d)) }
.alto-screen .as-pick:focus-visible { outline: 2px solid var(--fg, var(--ink)); outline-offset: 2px }
.alto-screen .as-pick .as-name { max-width: max-content; flex: 1 }
.alto-screen .as-publisher, .alto-screen .as-note { white-space: normal; color: var(--sub) }
.alto-screen .as-suggested { flex-shrink: 0 }`;
  document.head.append(style);
}

function part<K extends keyof HTMLElementTagNameMap>(tag: K, classes: string, text = "") {
  const el = document.createElement(tag);
  el.className = classes;
  el.textContent = text;
  return el;
}

const nothing = "Nothing here opens this yet.";
const opening = "Opening…";
const pressToUse = "Press to use";
/** All that is ever said of a named file that doesn't open. Which case it is, neither the person's screen nor the page around it says. */
const noFile = "This can't be opened here.";
/** That is said no sooner than this after the ask, also where its app doesn't start, so how long it took says nothing either. */
const NO_FILE_MS = 1500;
const STEADY_MS = 600;

/** The showing app controls the slot's position, clipping and other slots. Check again in the click itself. */
function steady(box: HTMLElement, scroll: (dy: number) => void) {
  let seen: DOMRectReadOnly | undefined;
  let slotY = 0;
  let since = Infinity;
  let lastRevealPress = -Infinity;
  let last = "";
  let frame = 0;
  const check = (button?: HTMLButtonElement, revealCover?: (dy: number) => void) => {
    if (!box.isConnected) return false;
    const r = box.getBoundingClientRect();
    const layer = box.parentElement!;
    const bounds = layer.getBoundingClientRect();
    const viewport = window.visualViewport;
    const x = viewport?.offsetLeft ?? 0;
    const y = viewport?.offsetTop ?? 0;
    // A tall slot can't fit. Track both its position and the part inside the host, visual viewport and seen cut.
    const tall = r.height > Math.min(bounds.height, viewport?.height ?? innerHeight);
    const hostTop = Math.max(y, bounds.top);
    const hostBottom = Math.min(y + (viewport?.height ?? innerHeight), bounds.bottom);
    const left = Math.max(x, bounds.left, r.left, bounds.left + (seen?.left ?? 0));
    const top = Math.max(hostTop, r.top, bounds.top + (seen?.top ?? 0));
    const right = Math.min(x + (viewport?.width ?? innerWidth), bounds.right, r.right, bounds.left + (seen?.right ?? Infinity));
    const bottom = Math.min(hostBottom, r.bottom, bounds.top + (seen?.bottom ?? Infinity));
    const whole = (a: DOMRect) => a.width > 0 && a.height > 0 && a.left >= left && a.top >= top && a.right <= right && a.bottom <= bottom;
    const eligible = tall || (!seen && whole(r));
    // Reject any overlap by another slot. Also hit-test the corners and middle for shell UI.
    const clear = (x: number, y: number) => box.contains(document.elementFromPoint(x, y));
    const visible = !document.hidden && left < right && top < bottom &&
      box.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
      ![...layer.children].some((s) => {
        if (s === box) return false;
        const other = s.getBoundingClientRect();
        return other.right > left && other.left < right && other.bottom > top && other.top < bottom;
      }) && clear(left + 1, top + 1) && clear(right - 1, top + 1) && clear(left + 1, bottom - 1) &&
      clear(right - 1, bottom - 1) && clear((left + right) / 2, (top + bottom) / 2);
    // Time spent cut off never counts as steady for unlocking.
    const positions = [Number(eligible), r.x, r.y, r.width, r.height, left, top, right, bottom];
    let shown = false;
    // The panel can scroll or reflow without the box moving.
    if (visible) for (const el of box.querySelectorAll("button")) {
      const a = el.getBoundingClientRect();
      positions.push(a.x, a.y, a.width, a.height);
      if (el === button) shown = (!eligible || (tall && revealCover) ? a.bottom > top && a.top < bottom : whole(a)) &&
        el.contains(document.elementFromPoint((Math.max(left, a.left) + Math.min(right, a.right)) / 2, (Math.max(top, a.top) + Math.min(bottom, a.bottom)) / 2));
    }
    const key = visible ? positions.join() : "";
    if (key !== last) {
      last = key;
      since = key ? performance.now() : Infinity;
    }
    if (!button || !shown) return false;
    const now = performance.now();
    if (tall) return now - since >= STEADY_MS;
    // A burst of clicks can outlast the scroll and its steady check.
    if (now - lastRevealPress < STEADY_MS) {
      lastRevealPress = now;
      return false;
    }
    if (now - since < STEADY_MS) return false;
    if (eligible) return true;
    // The host measures seen before the shell rounds the slot to device pixels.
    const above = Math.max(hostTop - r.top, seen ? seen.top - slotY : 0);
    const below = Math.max(r.bottom - hostBottom, seen ? slotY + r.height - seen.bottom : 0);
    if (above > 0 || (below > 0 && r.height <= bottom - hostTop)) {
      lastRevealPress = now;
      reset();
      button.onkeydown = (e) => { if (e.key === "Enter" && e.repeat) e.preventDefault(); };
      const reveal = revealCover ?? scroll;
      reveal(above > 0 ? -Math.ceil(above) : Math.ceil(below));
    }
    return false;
  };
  const watch = () => {
    check();
    frame = requestAnimationFrame(watch);
  };
  const reset = () => { last = ""; since = Infinity; };
  document.addEventListener("visibilitychange", reset);
  watch();
  return {
    check, reset,
    /** Whether what is in sight of the box has stood still long enough for a press in it to be meant. */
    still() {
      check();
      return performance.now() - since >= STEADY_MS;
    },
    placed(rect: DOMRectInit | null, y: number) {
      seen = rect ? DOMRectReadOnly.fromRect(rect) : undefined;
      slotY = y;
      reset();
    },
    stop() {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", reset);
    },
  };
}

/** The cover takes the click and reports native scroll distances (wheel or touch, including inertia). */
function coverIn(box: HTMLElement, scroll: (dy: number) => void) {
  const cover = part("button", "as-cover");
  cover.setAttribute("aria-label", pressToUse);
  const space = part("span", "");
  space.style.height = "100000px";
  cover.append(space);
  box.append(cover);
  cover.scrollTop = 50000;
  let last = cover.scrollTop;
  cover.onscroll = () => {
    // Taken away, it is back at 0. Nobody scrolled it there.
    if (!cover.isConnected) return;
    const dy = cover.scrollTop - last;
    last = cover.scrollTop;
    if (dy) scroll(dy);
  };
  return cover;
}

/** Experimental. The `slot` of an EmbedShell (embeds.ts): shows an entry one app keeps in the screen another app has for it. */
export function unstable_dataSlot<App extends ScreenApp, Loaded extends App = App>(host: ScreenHost<App, Loaded>): NonNullable<EmbedShell<Loaded>["slot"]> {
  const { personNow, signOutUnderWay, chosen, chooseScreen, maker } = host;
  function screenFor(a: ScreenApp, type: ScreenType, action: ScreenAction, path?: string) {
    const [screen, duplicate] = a.screens?.filter(v => v.type === type && v.action === action) ?? [];
    if (duplicate && !warned.has(a.id)) {
      warned.add(a.id);
      host.warn(a.id, `Multiple screens declare ${type}/${action}. Alto offers none of them.`);
    }
    if (screen && !duplicate && (path === undefined || screen.path === path)) return { type, action, path: screen.path };
  }
  return (box, by, post) => {
    styleSlot(box);
    const scroll = (dy: number) => post({ type: "alto:embed-scroll", dy });
    const guard = steady(box, scroll);
    by = { did: by.did, name: nameOf(by) };
    let height: number | null = null;
    const size = (next: number | null) => {
      if (height === next) return;
      height = next;
      guard.reset();
      post({ type: "alto:embed-size", height });
    };
    // Each panel or screen belongs to one generation. Clearing a slot also cancels pending opens.
    let type: ScreenType | undefined;
    let requested: ScreenAction = "view";
    let opened: ScreenAction | undefined;
    let wish: string | undefined;
    let data: unknown;
    let card: string | undefined;
    let handled: Handled | undefined;
    /** The address of the file the screen is to run on, and that file. */
    let address: string | undefined;
    let named: { did: string; file: string; theirs: boolean } | undefined;
    let soonest: Promise<unknown> | undefined;
    let revision: number | undefined;
    let generation = 0;
    let key = "";
    let asking = false;
    let viewing: { app: App; path: string } | undefined;
    let update: (() => void) | undefined;
    const stops = new Set<() => void>();
    const accountKey = () => type ? JSON.stringify([personNow(), by.did, type, opened ?? requested]) : "";
    const sameScreen = (app: ScreenApp) => viewing && type && opened &&
      installKey(app) === installKey(viewing.app) && screenFor(app, type, opened, viewing.path);
    const reset = (next?: typeof viewing) => {
      generation++;
      update = undefined;
      viewing = next;
      for (const stop of stops) stop();
      stops.clear();
      box.replaceChildren();
      guard.reset();
    };
    const panelInBox = () => {
      const scroll = part("div", "as-panel-scroll");
      const panel = part("div", "as-panel");
      scroll.append(panel);
      box.append(scroll);
      const sizes = new ResizeObserver(() => {
        if (box.contains(panel)) size(Math.ceil(panel.getBoundingClientRect().height));
      });
      sizes.observe(panel);
      stops.add(() => sizes.disconnect());
      return panel;
    };
    /** Whether an answer or a file decides which app opens here, and the person has nothing to choose. */
    const fixed = () => !!handled || address !== undefined;
    /** Whether this app may open here: the one that answered, the one the named file is of, else the person's choice. */
    const mayOpen = (app: ScreenApp) => handled ? app.bundleId === wish : address !== undefined ? app.bundleId === named?.did : chosen(key) === installKey(app);
    /** An answered card can't be shown: the page around it shows its own view of it. */
    const unavailable = () => {
      reset();
      box.style.visibility = "hidden";
      post({ type: "alto:embed-unavailable", revision });
    };
    /** The same words, height and message for every named file that doesn't open. */
    const notHere = async () => {
      reset();
      const turn = generation;
      const panel = panelInBox();
      panel.textContent = opening;
      await soonest;
      if (turn !== generation) return;
      panel.textContent = noFile;
      post({ type: "alto:embed-unavailable", revision });
    };
    const failed = () => {
      if (fixed()) return handled ? unavailable() : void notHere();
      reset();
      panelInBox().textContent = "Can't open this screen.";
    };
    const button = (text: string, act: () => void, classes = "as-quiet") => {
      const el = part("button", classes, text);
      el.onclick = (e) => {
        if (e.isTrusted && key === accountKey() && !signOutUnderWay() && guard.check(el)) act();
      };
      return el;
    };
    const open = async (asked: App, choose: boolean) => {
      if (!type || !opened) return;
      const offered = screenFor(asked, type, opened);
      if (!offered) return refresh(true);
      viewing = { app: asked, path: offered.path };
      const turn = ++generation;
      const app = await host.getApp(asked.id).catch(() => null);
      if (generation !== turn || key !== accountKey() || signOutUnderWay()) return;
      if (app === null) return failed();
      const screen = app && sameScreen(app);
      if (!app || !screen || (app.onlyNamed && !fixed()) || (opened !== requested && screenFor(app, type, requested))) {
        host.invalidateApps?.();
        return fixed() ? failed() : refresh(true);
      }
      if (choose) chooseScreen(key, installKey(app));
      if (!mayOpen(app)) return refresh(true);
      reset({ app, path: screen.path });
      asking = false;
      const session = generation;
      const current = () => session === generation && key === accountKey() && !signOutUnderWay() && mayOpen(app);
      // A view or an answered card has no cover and stays a viewer for the whole frame.
      const views = screen.action === "view" || !!handled;
      const unlocked = !views && !!host.unlocked?.(app);
      const line = part("div", "as-line");
      const icon = part("span", "as-tile");
      const name = nameOf(app);
      if (app.icon?.startsWith("data:image/")) {
        const img = document.createElement("img");
        img.alt = "";
        img.src = app.icon;
        icon.append(img);
      } else {
        icon.classList.add("as-letter");
        icon.textContent = name[0];
      }
      const launch = button("", () => host.open(app, current, named?.file), "as-quiet as-launch");
      launch.setAttribute("aria-label", "Open " + name);
      launch.append(icon, part("bdi", "as-name", name));
      const locked = "Locked";
      // Moving off the cover mustn't resize the button and restart its steady check.
      const status = part("span", "as-status", views ? "View" : unlocked ? "" : locked);
      status.setAttribute("role", "status");
      // A press that did nothing in the app is always said, and stays said until one does. On the line: under or over the
      // screen it would move what the person is about to press again. Words that fit beside "Open with…" in a 320 px window.
      let said = "";
      const show = (text: string) => { status.textContent = said || text; };
      const say = (text: string) => {
        said = text;
        line.classList.toggle("as-says", !!text);
        show("");
      };
      const notDone = screen.action === "respond" ? "Not sent" : "Not done";
      line.append(launch);
      // The card may say one thing and a stranger's file another.
      if (named?.theirs && !handled) line.append(part("span", "as-theirs", "Someone else's file"));
      line.append(part("span", "as-maker", maker(app)), status);
      if (!fixed()) line.append(button("Open with…", () => refresh(true)));
      const body = part("div", "as-body");
      box.append(line, body);

      // Scroll the page under the cover first. Only the remainder goes to the showing app.
      const pages = part("div", "as-pages");
      pages.onscroll = guard.reset;
      body.append(pages);
      const cover = views || unlocked ? undefined : coverIn(body, (dy) => {
        const before = pages.scrollTop;
        pages.scrollTop += dy;
        const rest = dy - (pages.scrollTop - before);
        if (rest) scroll(rest);
      });
      let quietAt = 0;
      let timer = 0;
      let ready: (() => void) | undefined;
      const uncover = () => {
        clearTimeout(timer);
        if (!ready || !current()) return;
        const left = quietAt - performance.now();
        if (left > 0) {
          timer = window.setTimeout(uncover, left);
          return;
        }
        ready();
        if (!cover) return;
        cover.remove();
        say("Unlocked. Press again");
      };
      stops.add(() => clearTimeout(timer));
      const again = () => {
        quietAt = performance.now() + STEADY_MS;
        uncover();
      };
      const start = async (replace?: () => void) => {
        const viewer = views || (!unlocked && !replace);
        const frame = part("div", "as-frame");
        frame.style.visibility = "hidden";
        frame.inert = !!cover;
        if (!viewer && height) frame.style.minHeight = height - line.offsetHeight + "px";
        pages.prepend(frame);
        let send: ((msg: unknown) => void) | undefined;
        let sent: unknown;
        let loaded = false;
        let askedHit = false;
        let stopped = false;
        let end: (() => void) | undefined;
        const stop = () => {
          stopped = true;
          stops.delete(stop);
          end?.();
          frame.remove();
        };
        stops.add(stop);
        const live = () => !stopped && current();
        // Reports can precede the first drawing. Keep the old size throughout the unlock swap.
        let reported: number | undefined;
        const fit = () => {
          if (!live() || !loaded || (viewer ? quietAt : frame.inert)) return;
          if (reported === undefined) {
            if (viewer) size(null);
            return;
          }
          frame.style.minHeight = reported + "px";
          size(Math.min(100_000, line.offsetHeight + reported));
        };
        const changed = () => {
          if (!live() || !send || sent === data) return;
          sent = data;
          send({ type: "alto:data", data });
        };
        const embed: EmbedOf = {
          by, selection: { get: () => null, subscribe: () => () => {} },
          onSize(height) {
            if (!height) return;
            reported = height;
            fit();
          },
          role: viewer ? "viewer" : undefined,
          screen: {
            type: screen.type, action: screen.action, card, handled, file: named?.file,
            current(now) {
              return live() && (!now || (now.hash === app.hash && !!sameScreen(now)));
            },
            changed() {
              if (!live()) return;
              host.invalidateApps?.();
              refresh();
            },
            hello() {
              if (!live()) return;
              sent = data;
              return data;
            },
            message(msg, postToFrame, pressed) {
              if (!live()) return;
              if (msg.type === "alto:data") {
                send = postToFrame;
                changed();
              }
              if (msg.type === "alto:screen-press" && askedHit && typeof msg.control === "boolean") {
                askedHit = false;
                host.count?.(msg.control ? "screen-press/control" : "screen-press/other");
              }
              if (msg.type !== "alto:answer" || viewer || frame.inert || !loaded || views) return;
              // Without a cover, nothing else holds a press back that was meant for what stood here before.
              if (unlocked && !guard.still()) return say(`${notDone}. Press again`);
              const value = json(msg.data);
              const answer = screen.action === "respond" ? readAnswer(screen.type, data, value)?.answer : value;
              if (!answer || typeof answer !== "object" || Array.isArray(answer)) {
                host.warn(app.id, `Alto dropped an invalid ${screen.type}/${screen.action} answer.`);
                say("Can't be used here");
                return;
              }
              say("");
              const shown = json(msg.shown);
              if (msg.shown !== undefined && shown === undefined) host.warn(app.id, "Alto dropped what the card showed at the press: more than 64 KB, or not JSON.");
              post({ type: "alto:embed-answer", revision, data: answer, shown, pressed, screenType: screen.type, action: screen.action, app: { did: app.bundleId, name } });
            },
          },
        };
        if (viewer && cover) {
          cover.onpointerenter = cover.onpointerdown = cover.onfocus = () => show(pressToUse);
          cover.onpointerleave = cover.onblur = () => show(locked);
          const reveal = (dy: number) => {
            const top = box.getBoundingClientRect().top;
            scroll(dy);
            window.setTimeout(() => {
              if (!live() || quietAt || box.getBoundingClientRect().top !== top) return;
              say("Scroll to see all of it");
            }, 350);
          };
          cover.onclick = (e) => {
            if (!e.isTrusted || !live() || !loaded) return;
            // It moved just now, or isn't all in sight.
            if (!guard.check(cover, reveal)) return say(`${notDone}. Press again`);
            cover.onpointerenter = cover.onfocus = cover.onpointerleave = cover.onblur = null;
            cover.onpointerdown = cover.onpointerup = cover.onkeydown = cover.onkeyup = cover.onclick = again;
            say("Unlocking…");
            again();
            update = undefined;
            host.used?.(app);
            if (e.detail) {
              const r = frame.getBoundingClientRect();
              askedHit = true;
              send?.({ type: "alto:screen-press", x: e.clientX - r.x, y: e.clientY - r.y });
            }
            void start(stop);
          };
        }
        const fail = () => { if (live()) failed(); };
        try {
          end = await host.mount(frame, app, screen.path, embed, {
            fail,
            loaded(on) {
              if (!live()) return;
              loaded = on;
              frame.style.visibility = on ? "" : "hidden";
              frame.classList.toggle("loaded", on);
              if (viewer) {
                if (on && !quietAt) {
                  guard.reset();
                  update = changed;
                  // Let the first drawing report its size before restoring the host's fallback after a panel.
                  if (reported === undefined) requestAnimationFrame(fit);
                  else fit();
                }
              } else if (on) {
                replace?.();
                replace = undefined;
                if (unlocked) requestAnimationFrame(() => { if (live() && reported === undefined) size(null); });
                ready = () => {
                  frame.inert = false;
                  fit();
                  if (cover?.matches(":focus-visible")) frame.querySelector("iframe")?.focus({ preventScroll: true });
                };
                uncover();
              } else ready = undefined;
            },
          });
          if (!live()) end();
        } catch {
          fail();
        }
      };
      void start();
    };

    // refresh(true) asks for a press here. refresh() follows the choice for this key unless already asking or the screen changed.
    const refresh = (menu = asking) => {
      asking = menu && !fixed();
      reset(asking ? undefined : viewing);
      if (!type) {
        box.style.visibility = "";
        panelInBox().textContent = nothing;
        return;
      }
      if (personNow() === undefined || signOutUnderWay()) return;
      const name = type;
      key = accountKey();
      const turn = generation;
      if (address !== undefined && !handled) {
        opened = requested;
        // Finding it can bring its app or a build of it here. Told of that, this must not start again.
        viewing = named = undefined;
        key = accountKey();
        const fresh = () => turn === generation && key === accountKey() && !signOutUnderWay();
        soonest = new Promise((done) => setTimeout(done, NO_FILE_MS));
        box.style.visibility = "";
        panelInBox().textContent = opening;
        void (personNow() ? Promise.resolve(host.fileAt?.(address)) : Promise.resolve(undefined)).catch(() => undefined).then((found) => {
          if (!fresh()) return;
          if (found && screenFor(found.app, name, requested)) {
            named = { did: found.app.bundleId, file: found.file, theirs: found.theirs };
            return open(found.app, false);
          }
          void notHere();
        });
        return;
      }
      void host.listApps().then((all) => {
        if (turn !== generation || key !== accountKey() || signOutUnderWay()) return;
        if (handled) {
          opened = requested;
          key = accountKey();
          const app = all.find(a => mayOpen(a) && screenFor(a, name, requested));
          if (!app) return unavailable();
          box.style.visibility = "";
          return open(app, false);
        }
        let action = requested;
        const free = all.filter(a => !a.onlyNamed);
        let apps = free.filter(a => screenFor(a, name, action));
        if (!apps.length && action !== "view") {
          action = "view";
          apps = free.filter(a => screenFor(a, name, action));
          // Viewers at most: no answer comes from here, and the page around it offers its own way.
          post({ type: "alto:embed-unavailable", revision });
        }
        if (opened && opened !== action) asking = true;
        opened = action;
        key = accountKey();
        const kept = chosen(key);
        const picked = apps.find((a) => installKey(a) === kept);
        box.style.visibility = "";
        if (viewing && (!picked || !sameScreen(picked))) asking = true;
        if (picked && !asking) return open(picked, false);
        viewing = undefined;
        if (kept && !picked) chooseScreen(key);
        guard.reset();
        const panel = panelInBox();
        if (!apps.length) {
          panel.textContent = nothing;
          const offer = wish && host.offer?.(wish);
          if (offer) panel.append(button("Get " + offer.name, offer.get));
          // Nothing to do here: the page around it may have its own view.
          else if (requested === "view") post({ type: "alto:embed-unavailable", revision });
          return;
        }
        const what = screenTypes[name].name.toLowerCase();
        const verb = opened === "respond" ? "Respond to" : opened === "edit" ? "Edit" : "View";
        panel.append(part("div", "as-question", verb + " this " + what + " from " + by.name + " with"));
        for (const app of apps) {
          const name = nameOf(app);
          const pick = button("", () => void open(app, true), "as-pick");
          pick.append(part("bdi", "as-name", name), part("span", "as-publisher", maker(app)));
          if (app.bundleId === wish) pick.append(part("span", "as-suggested", "Suggested"));
          panel.append(pick, part("div", "as-note", name + " gets what these entries hold, from now on, and may send it to its own server."));
        }
        if (picked) panel.append(button("Forget choice", () => { chooseScreen(key); refresh(); }));
      }).catch(() => {
        if (turn !== generation) return;
        // A named file's or an answered card's own line says it already.
        const said = fixed();
        failed();
        if (!said) post({ type: "alto:embed-unavailable", revision });
      });
    };
    const offApps = host.onAppsChanged(() => {
      const was = viewing;
      if (!type) return;
      if (address !== undefined && !handled) {
        // Only a running screen follows its app. Its file is looked up again, as the person's access may have changed.
        if (was) void host.getApp(was.app.id).catch(() => undefined).then((now) => {
          if (viewing === was && now?.hash !== was.app.hash) refresh();
        });
        return;
      }
      if (!was) return refresh();
      const name = type;
      void host.listApps().then((apps) => {
        if (viewing !== was) return;
        const now = apps.find(a => a.id === was.app.id);
        if (!now || !sameScreen(now) || (now.onlyNamed && !fixed()) || (opened !== requested && apps.some(a => !a.onlyNamed && screenFor(a, name, requested)))) return refresh(true);
        if (now.hash !== was.app.hash) refresh();
      }, () => { if (viewing === was) failed(); });
    });
    const offChoice = host.onChoiceChanged(() => {
      if (fixed() || !opened || key !== accountKey() || signOutUnderWay()) return;
      if (viewing) {
        if (!mayOpen(viewing.app)) refresh(true);
      } else if (!asking && chosen(key)) refresh();
    });
    const offAccount = host.onAccount(() => {
      // Never hand an entry left over from another account to this person's choice.
      if (key && key !== accountKey()) {
        type = undefined;
        data = undefined;
        reset();
      } else if (!key && type) refresh();
    });
    return {
      placed: guard.placed,
      receive(msg) {
        if (msg.type !== "alto:embed-data") return;
        const value = json(msg.data);
        const request = namedScreen(screenType(msg.screenType), msg.action);
        const kept = msg.handled as Partial<Handled> | undefined;
        const id = isCardId(msg.card) ? msg.card : undefined;
        // Anything but text names no file, which isn't the same as naming none.
        const at = msg.file === undefined ? undefined : typeof msg.file === "string" ? msg.file : "";
        // A page hears of its card and its answer only as it starts.
        const same = type === request?.type && requested === request?.action && wish === msg.app && card === id && address === at && !handled && !kept;
        if (!same) {
          opened = undefined;
          viewing = undefined;
        }
        type = value !== undefined ? request?.type : undefined;
        requested = request?.action ?? "view";
        wish = typeof msg.app === "string" ? msg.app : undefined;
        data = value;
        card = id;
        address = at;
        if (!same) named = undefined;
        handled = kept ? { shown: json(kept.shown), answer: json(kept.answer) } : undefined;
        revision = typeof msg.revision === "number" ? msg.revision : undefined;
        // Only a running viewer may take an update in place. Drop an unlocked or still starting frame.
        if (type && same && update && key === accountKey()) {
          guard.reset();
          update();
        } else refresh(same && asking);
      },
      stop() {
        offAccount();
        offChoice();
        offApps();
        guard.stop();
        reset();
      },
    };
  };
}
