// The page's side of the shell's timings: how long the shell takes to load, to answer a press, a key or a scroll, and to open an app, a
// file or a page, every time. Presses and keys are told by the browser (Event Timing), so nothing of this waits on a
// frame or reads the layout while someone presses; opens are told by the route and the app's pane.
//
// A time counts only if its clock was the person's wait: not one that overlaps a time the page was hidden, frozen or
// under a native dialog (wasAway), nor one the computer slept through (waited).
import type { FirstContent } from "../../../../../packages/protocol/src/perf-reports";
import type { watchSlowSpots } from "../../../../sandbox/src/slow-spots";
import type { OpenTiming } from "../../runtime/sandbox/sandbox";
import { composing } from "alto-ui/keys";
import { tabAt } from "../../shell/tabs/navigation/addresses";
import { SHELL_PAGES } from "../../shell/pages";
import { OPEN_DRAFT, OPEN_LIVE_FILE, OPEN_AGENT_SESSION } from "../../shell/shell-actions";
import { NEW_TAB_ID, isStartId } from "../../shell/tabs/tab-ids";
import { getTabInfo } from "../../shell/tabs/tabs";
import { appPlace, timingRows, type NETS, type Part, type Timing, type What } from "./timings";
import { fromTable } from "alto-ui/from-table";

const PAGE: Readonly<Record<string, string>> = { "": "home", ...Object.fromEntries(Object.entries(SHELL_PAGES).map(([name, page]) => [name, page.timing])) };

const tabPlace = (id: string) => (id === NEW_TAB_ID ? "new-tab" : isStartId(id) ? "start-page" : appPlace(getTabInfo(id)?.app?.did));

/** Where a path is, in the timings' words. */
function placeOf(pathname: string): string {
  const id = tabAt(pathname)?.id;
  if (id) return tabPlace(id);
  const first = pathname.split("/").find(Boolean)?.toLowerCase() ?? "";
  return fromTable(PAGE, first) ?? "link";
}

const partOf = (el: EventTarget | null): Part => {
  const at = el instanceof Element ? el.closest('[role="menu"],[role="listbox"],dialog,.chat-float,.chat-face,[role="dialog"],.nav-panel,header.header') : null;
  if (!at) return "page";
  if (at.matches('[role="menu"],[role="listbox"]')) return "menu";
  if (at.matches(".chat-float,.chat-face")) return "assistant";
  if (at.matches(".nav-panel,.nav-menu")) return "sidebar";
  return at.matches("header") ? "header" : "dialog";
};

const rows = timingRows();
let away: (start: number, end: number) => boolean = () => true;

/** How far the wall clock is ahead of the page's: it moves when the computer slept, as the page's stands still in some browsers. */
const drift = () => Date.now() - performance.timeOrigin - performance.now();

/** The person's last act that may open something, and the drift then. */
type Act = { at: number; drift: number; lookup?: number };
let act: Act | undefined;
/** An act this long ago opened nothing: what opens now opens by itself, or was looked up (looksUp). */
const ACT_MS = 1000;
const acted = (at: number) => void (act = { at, drift: drift() });
const lastAct = (): Act | undefined => (act && performance.now() - act.at < ACT_MS ? act : undefined);

/** The tabs just looked up, by id, each with the act that asked for it: they may have pressed something else since. */
const lookedUp = new Map<string, { by: Act; at: number }>();
/** The last answer to a question in a dialog: what waits for one waits from there, as the time to read it was theirs. */
let answer: Act | undefined;
/** A file or app is to be looked up, for the act just made. Answers what to call with the tab it is, just before that opens. */
export function looksUp(): <T extends string | undefined>(id: T) => T {
  const by = lastAct();
  return (id) => {
    if (id && by) lookedUp.set(id, { by: answer && answer.at > by.at ? answer : by, at: performance.now() });
    return id;
  };
}
/** The act that opens `where`, once. */
function actFor(where: string): Act | undefined {
  const found = lookedUp.get(where);
  lookedUp.delete(where);
  const by = found && performance.now() - found.at < ACT_MS ? { ...found.by, lookup: found.at - found.by.at } : lastAct();
  act = undefined;
  return by;
}

/**
 * The open under way: where to (an app's tab, or a path), since when, and whether it is over: it showed, or won't. `last`: when
 * it was last seen waiting, each second; a longer gap than GAP_MS is a computer that slept while the page's clock ran on.
 * `awaits`: its frame showed, and its content may still come, until `till`; it is seen waiting as long.
 */
let open: { where: string; start: number; drift: number; last: number; over: boolean; lookup?: number; resumed?: true; awaits?: { stages: OpenStages; place: string; till: number } } | undefined;
let beat: ReturnType<typeof setInterval> | undefined;
const GAP_MS = 10_000;
/** How long after its frame showed an app's content is waited for: what comes later isn't counted. */
const CONTENT_MS = 2 * 60_000;
const beats = () => {
  if (open) open.last = performance.now();
  clearInterval(beat);
  beat = setInterval(() => {
    if (!open) return;
    const now = performance.now();
    if (now - open.last > GAP_MS) return end();
    open.last = now;
    if (open.awaits && now >= open.awaits.till) pending(open.awaits.till, "timeout");
  }, 1000);
};
const waiting = (start: number, from: number, where: string, by?: { lookup?: number; resumed?: true }) => {
  open = { where, start, ...by, drift: from, last: performance.now(), over: false };
  beats();
};
const end = () => {
  if (open) {
    open.over = true;
    open.awaits = undefined;
  }
  clearInterval(beat);
};
/** The open's wait till `now`, or undefined when it wasn't the person's. */
const waited = (o: NonNullable<typeof open>, now: number) => (away(o.start, now) || now - o.last > GAP_MS || Math.abs(drift() - o.drift) > 1000 ? undefined : now - o.start);
/** What an app's content counts as: an open's from the press, a load's from the navigation (no press started it), as open-load is apart from open. */
const contentWhat = (o: { start: number }, listed: boolean, came: boolean): What =>
  o.start ? (listed ? (came ? "list-complete" : "list-pending") : came ? "open-content" : "content-pending") : listed ? (came ? "load-list" : "load-list-pending") : came ? "load-content" : "load-content-pending";
/** The wait for a shown app's content ends at `now`: what is still to come counts as pending, for as long as they waited. */
const pending = (now: number, reason: "left" | "timeout" | "failed") => {
  if (!open?.awaits) return;
  const { stages, place } = open.awaits;
  const ms = waited(open, now);
  if (ms !== undefined) {
    for (const part of expected(place, stages)) {
      if (!stages[part]) rows.add(contentWhat(open, part === "listed", false), place, reason, ms);
    }
  }
  end();
};
const leave = (now = performance.now()) => {
  if (!open) return;
  if (open.over) return pending(now, "left");
  // An app's only: a link's page may be asking them something (to sign in, to add the app), which is no wait.
  const ms = open.where.startsWith("/") ? undefined : waited(open, now);
  if (ms !== undefined) rows.add("left", tabPlace(open.where), undefined, ms);
  end();
};

/** Where the address is: an app's tab, or a path. */
const here = () => tabAt(location.pathname)?.id ?? location.pathname;

/** App tab `id` is to open (openAt): the wait counts from its act on, also when they leave before its route shows. */
export function asked(id: string): void {
  if (id === here()) return;
  const by = actFor(id);
  // Pressed again while it opens: they still wait since the first press.
  if (open && !open.over && open.where === id) return;
  if (!by) return;
  leave(by.at);
  waiting(by.at, by.drift, id, { lookup: by.lookup });
}

/**
 * The address is `where` from now: an open begins, at the act that asked for it. With none, it is the one under way going
 * on (a link's address becoming its file's), or nobody's.
 */
function begins(where: string): void {
  if (open?.where === where) return;
  const by = actFor(where);
  if (by) {
    leave(by.at);
    waiting(by.at, by.drift, where, { lookup: by.lookup });
  } else if (open && !open.over) open.where = where;
  else {
    // It went on by itself: nobody left the content still to come there.
    end();
    open = { where, start: 0, drift: 0, last: 0, over: true };
  }
}

/** The page of `where` is drawn, or on its way. False once the address went on elsewhere, while that page is still to come. */
export function going(where: string): boolean {
  if (where !== here()) return false;
  // Where the browser didn't say so as it began (the Navigation API).
  begins(where);
  return true;
}

/** One launch of an app's frame: when each stage of it was, how it opened, and which content its page has told of. */
export interface OpenStages {
  reading?: number;
  record?: number;
  prepared?: number;
  launch?: number;
  path?: OpenTiming["path"];
  hasFile?: boolean;
  content?: FirstContent;
  listed?: boolean;
}

/** Artifacts reports only on its start page. Other apps may never send a content message. */
function expected(place: string, stages: OpenStages): ("content" | "listed")[] {
  if (place === "app:browse") return ["content", "listed"];
  if (place === "app:pages" || (place === "app:artifacts" && !stages.hasFile)) return ["content"];
  return [];
}

/** A frame can report its content before its tab comes forward, or after the shell has shown it: each kind counts once a launch. */
export function contentShown(stages: OpenStages, content: FirstContent) {
  const now = performance.now();
  if (open?.awaits?.stages === stages && now >= open.awaits.till) return pending(open.awaits.till, "timeout");
  if (content === "listed") {
    if (stages.listed) return;
    stages.listed = true;
  } else {
    if (stages.content) return;
    stages.content = content;
  }
  if (!open?.awaits || open.awaits.stages !== stages || open.where !== here()) return;
  const ms = waited(open, now);
  if (ms === undefined) return end();
  rows.add(contentWhat(open, content === "listed", true), open.awaits.place, content, ms);
  if (expected(open.awaits.place, stages).every((part) => stages[part])) end();
}

/** The frame of `stages` goes: at a press (its tab closed, an update) the content still to come was left, else nobody waited for it. */
export function frameGone(stages: OpenStages): void {
  if (open?.awaits?.stages !== stages) return;
  const by = lastAct();
  if (by) pending(by.at, "left");
  else end();
}

/** What `where` opened is there, drawn with the next paint. An app's `ready`: when it was ready to show, before the press for one that was open already. */
export function shown(where: string, app?: { did: string; ready: number; stages: OpenStages }): void {
  if (!going(where)) return;
  const o = open!;
  // An address still being looked up: what it goes on to shows.
  if (o.over || (!app && where.startsWith("/") && placeOf(where) === "link")) return;
  requestAnimationFrame(() =>
    setTimeout(() => {
      if (o !== open || o.over || o.where !== where) return;
      const ms = waited(o, performance.now());
      end();
      // A page of the shell's that the browser loaded at: its load is the paints'.
      if (ms === undefined || (!o.start && !app)) return;
      if (!app) return rows.add("page", where.startsWith("/") ? placeOf(where) : tabPlace(where), undefined, ms);
      const place = appPlace(app.did);
      const kind = !o.start ? "open-load" : app.ready < o.start ? "switch" : "open";
      rows.add(kind, place, undefined, ms);
      if (kind === "switch" && !o.resumed) return;
      const { reading, record, prepared, launch, path } = app.stages;
      if (o.lookup !== undefined) rows.add("open-lookup", place, undefined, o.lookup);
      // A hover can start the pane before the press. Count only the part the person waited for.
      const span = (what: What, from?: number, to?: number) => {
        if (from !== undefined && to !== undefined && to >= o.start) rows.add(what, place, path, to - Math.max(o.start, from));
      };
      span("open-record", reading, record);
      span("open-prepare", record, prepared);
      span("open-frame", launch, app.ready);
      if (place.startsWith("app:")) {
        if (app.stages.content) rows.add(contentWhat(o, false, true), place, app.stages.content, ms);
        if (app.stages.listed) rows.add(contentWhat(o, true, true), place, "listed", ms);
        if (expected(place, app.stages).every((part) => app.stages[part])) return;
        o.awaits = { stages: app.stages, place, till: performance.now() + CONTENT_MS };
        beats();
      }
    }),
  );
}

/** Pages that go on to an app by themselves: what they show meanwhile isn't it. */
const GO_ON = ["library", "chat", "explore"];
/** The route's page `where` is drawn. Explore, where it is the page itself, says so. */
export function pageShown(where: string): void {
  if (where.startsWith("/") && GO_ON.includes(placeOf(where))) going(where);
  else shown(where);
}

/**
 * The wait until an opening failed or, with `asks`, until it asked the person to sign in or to press Open first, which is no
 * failure. Separate from pages that showed: of those, only the content still to come ends, pending where the app failed.
 */
export function refused(where: string, asks?: "sign-in" | "press"): void {
  if (!going(where) || !open) return;
  const now = performance.now();
  if (open.over) return asks ? end() : pending(now, "failed");
  const ms = waited(open, now);
  if (ms !== undefined && !where.startsWith("/")) rows.add(asks ? "open-asks" : "open-refused", tabPlace(where), asks, ms);
  end();
}

/** Pressing Open after a prompt starts a new wait on the same tab. */
export function resumeOpen(where: string): void {
  if (open?.where === where && open.over && !open.awaits && where === here()) waiting(performance.now(), drift(), where, { resumed: true });
}

/** How often a page that stays in front sends what it has. */
const EVERY_MS = 5 * 60_000;

/** Starts the watching; `send` gets what was counted, when the page hides (then at once) and every few minutes while the browser is idle. */
export function watchTimings(spots: ReturnType<typeof watchSlowSpots>, send: (requests: Timing[][]) => void): void {
  // A browser that runs a test isn't anybody's.
  if (navigator.webdriver) return;
  away = spots.wasAway;
  const landed = location.pathname;
  waiting(0, 0, tabAt(landed)?.id ?? landed);

  // The browser tells only of inputs of 16 ms and more: the rest are the ones counted here that it didn't tell of.
  type Input = { what: "press" | "key"; at: number; path: string; part: Part; skip?: true };
  const told = typeof PerformanceEventTiming === "function" && "interactionId" in PerformanceEventTiming.prototype;
  let inputs: Input[] = [];
  /** By interaction, a press's or a key's several events: its longest, and when its first began. */
  let slow = new Map<number, Input & { ms: number; start: number }>();
  const names = new Set(["pointerdown", "pointerup", "click", "keydown", "keyup"]);
  const take = (list: PerformanceEntry[]) => {
    for (const e of list as (PerformanceEventTiming & { interactionId: number })[]) {
      if (!e.interactionId || !names.has(e.name)) continue;
      const was = slow.get(e.interactionId);
      if (was) {
        was.at = Math.min(was.at, e.startTime);
        if (e.duration > was.ms) Object.assign(was, { ms: e.duration, start: e.startTime });
      } else slow.set(e.interactionId, { what: e.name.startsWith("key") ? "key" : "press", at: e.startTime, path: location.pathname, part: partOf(e.target), ms: e.duration, start: e.startTime });
    }
  };
  let watching: PerformanceObserver | undefined;
  if (told) {
    const heard = (what: Input["what"]) => (e: Event) => {
      if (!e.isTrusted || inputs.length >= 5000) return;
      // A key an input method takes to compose with (229) draws nothing by itself: neither a fast one nor a slow one.
      const skip = e instanceof KeyboardEvent && composing(e);
      inputs.push({ what, at: e.timeStamp, path: location.pathname, part: partOf(e.target), ...(skip && { skip }) });
    };
    // pointerup: a press that became a scroll ends in a pointercancel, and is no input the browser times.
    addEventListener("pointerup", heard("press"), { capture: true, passive: true });
    addEventListener("keydown", heard("key"), { capture: true, passive: true });
    watching = new PerformanceObserver((list) => take(list.getEntries()));
    watching.observe({ type: "event", durationThreshold: 16, buffered: true } as PerformanceObserverInit);
  }
  // A scroll is a run of them, begun by the wheel or a finger (a page scrolls by itself too), and as slow as its longest frame.
  type Scroll = { at: number; till: number; path: string; part: Part };
  let scrolls: Scroll[] = [];
  let frames: PerformanceEntry[] = [];
  let frameWatch: PerformanceObserver | undefined;
  if (PerformanceObserver.supportedEntryTypes?.includes("long-animation-frame")) {
    let rolled = -Infinity;
    for (const ev of ["wheel", "touchmove"]) addEventListener(ev, (e) => void (rolled = e.timeStamp), { capture: true, passive: true });
    addEventListener(
      "scroll",
      (e) => {
        const run = scrolls.at(-1);
        if (run && e.timeStamp - run.till < 200) run.till = e.timeStamp;
        else if (e.timeStamp - rolled < 200 && scrolls.length < 1000) scrolls.push({ at: e.timeStamp, till: e.timeStamp, path: location.pathname, part: partOf(e.target) });
      },
      { capture: true, passive: true },
    );
    const keep = (list: PerformanceEntry[]) => {
      if (scrolls.length) frames.push(...list.filter((f) => f.startTime + f.duration > scrolls[0]!.at).slice(0, 1000 - frames.length));
    };
    frameWatch = new PerformanceObserver((list) => keep(list.getEntries()));
    frameWatch.observe({ type: "long-animation-frame" });
  }
  const onClick = (e: Event) => {
    if (!e.isTrusted) return;
    acted(e.timeStamp);
    if (!(e.target instanceof Element) || !e.target.closest("button,a")) return;
    const part = partOf(e.target);
    if (part === "dialog") answer = act;
    // An answer to what the open under way asked first (to add the app, to sign in, a permission).
    if (!open || open.over) return;
    if (part === "dialog" || (part === "page" && placeOf(location.pathname) === "link")) waiting(e.timeStamp, drift(), open.where);
  };
  addEventListener("click", onClick, { capture: true, passive: true });
  addEventListener("keydown", (e: KeyboardEvent) => e.isTrusted && !e.repeat && acted(e.timeStamp), { capture: true, passive: true });
  // Back, and an app that asks for a file: neither is a press here, unless one of the shell's just asked for it.
  const elsewhere = () => !(act && performance.now() - act.at < 100) && acted(performance.now());
  for (const asks of [OPEN_LIVE_FILE, OPEN_AGENT_SESSION, OPEN_DRAFT]) addEventListener(asks, elsewhere, { capture: true });
  // An open begins as the address changes, which is before a page whose code has yet to load is drawn. A browser that
  // doesn't say so (Safari before 26.2) has it begin at that draw, and one that took longer than ACT_MS isn't counted.
  const navigation = (window as { navigation?: EventTarget }).navigation;
  if (navigation)
    navigation.addEventListener("currententrychange", (e) => {
      if ((e as Event & { navigationType?: string }).navigationType === "traverse") elsewhere();
      begins(here());
    });
  else addEventListener("popstate", elsewhere, { capture: true });

  let loaded = false;
  const count = () => {
    if (watching) take(watching.takeRecords());
    // Each slow one is one of those counted here: a key by its keydown, a press by its pointerup, a moment after it began.
    for (const s of slow.values()) {
      const i = inputs.findIndex((i) => i.what === s.what && i.at >= s.at - 1 && i.at <= s.at + 2000);
      const own = i < 0 ? s : inputs.splice(i, 1)[0]!;
      if (own.skip) continue;
      if (s.ms <= spots.maxFrameMs && !away(s.start, s.start + s.ms)) rows.add(s.what, placeOf(own.path), own.part, s.ms);
    }
    // One this new may be slow, and not told yet: it isn't counted.
    const till = performance.now() - 300;
    for (const i of inputs) if (!i.skip && i.at < till && !away(i.at, i.at + 50)) rows.add(i.what, placeOf(i.path), i.part, 0);
    inputs = [];
    slow = new Map();
    if (frameWatch) frames.push(...frameWatch.takeRecords());
    for (const s of scrolls) {
      const longest = Math.max(0, ...frames.filter((f) => f.startTime < s.till && f.startTime + f.duration > s.at).map((f) => f.duration));
      if (longest <= spots.maxFrameMs && !away(s.at, s.till)) rows.add("scroll", placeOf(s.path), s.part, longest);
    }
    scrolls = [];
    frames = [];
  };
  /** The load's own, once: at the first hide or the first send, when its largest paint is settled. */
  const countLoad = () => {
    if (loaded) return;
    loaded = true;
    const nav = performance.getEntriesByType("navigation")[0] as (PerformanceNavigationTiming & { activationStart?: number }) | undefined;
    const from = nav?.activationStart ?? 0;
    const largest = spots.largestPaint();
    const welcome = landed === "/" && performance.getEntriesByName("alto:welcome", "mark").length > 0;
    const part = largest?.target === "img[data-slot=welcome-poster]" ? "welcome-poster" : "welcome";
    const add = (what: What, ms: number | undefined, path: string, start = from) => {
      if (ms !== undefined && ms > 0 && ms < 60_000 && !away(0, ms)) rows.add(what, placeOf(path), welcome && path === "/" ? part : undefined, Math.max(0, ms - start));
    };
    const paint = performance.getEntriesByName("first-contentful-paint")[0]?.startTime;
    if (landed === "/") add("home-handoff", performance.getEntriesByName("alto:home-handoff", "mark")[0]?.startTime, landed);
    add("first-byte", nav?.responseStart, landed);
    add("first-paint", paint, landed);
    if (largest) add("largest-paint", largest.ms, largest.route);
    if (landed === "/" && nav && nav.responseStart > 0 && nav.responseStart >= from) {
      const byte = nav.responseStart;
      if (nav.requestStart > 0 && nav.requestStart >= from && nav.requestStart <= byte) add("request-byte", byte, landed, nav.requestStart);
      if (paint !== undefined && paint >= byte) add("byte-paint", paint, landed, byte);
      if (largest?.route === landed && largest.ms >= byte) add("byte-largest", largest.ms, landed, byte);
    }
  };
  const flush = () => {
    countLoad();
    count();
    const all = rows.take();
    if (all.length) send(all);
  };
  setInterval(() => document.visibilityState === "visible" && (typeof requestIdleCallback === "function" ? requestIdleCallback(flush, { timeout: 10_000 }) : flush()), EVERY_MS);
  const hide = (e: Event) => {
    // As it was just before: from the hide on, it is away.
    leave(e.timeStamp - 1);
    flush();
  };
  addEventListener("pagehide", hide);
  document.addEventListener("visibilitychange", (e) => document.visibilityState === "hidden" && hide(e));
}

/** The connection, in the timings' words. */
export function netNow(): (typeof NETS)[number] {
  const rtt = (navigator as Navigator & { connection?: { rtt?: number } }).connection?.rtt;
  return rtt === undefined ? "unknown" : rtt < 75 ? "near" : rtt < 200 ? "mid" : "far";
}
