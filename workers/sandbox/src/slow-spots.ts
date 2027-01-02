import type { PerfReport } from "../../../packages/protocol/src/perf-reports.ts";

/**
 * A page's slow spots, each group handed to `emit` (packages/protocol/src/perf-reports.ts PerfReport): long
 * animation frames (Chromium; else long tasks) of 50 ms or more, with the scripts that ran in them and what the
 * person was doing (tap, typing, scroll; `load` in the first 5 s, else `idle`), and the web vitals past good (LCP 2.5
 * s, INP 200 ms, CLS 0.1 in thousandths) once, as the page hides, each report under the path it began on (pathAt).
 * Gathered by what they share and handed on every 15 s at most, 20 groups at a time and 120 an hour. Times, element
 * shapes (tag and data-slot or role, never text) and script URLs without queries only, and the device and page state
 * as fixed words (`device`: cores, memory, browser engine and form, power, and whether the frame came as the page was
 * hidden or shown, its window had no focus, or it was on the screen late). A frame that overlaps a time the page was away (hidden, scrolled out of sight in the page around it,
 * frozen, in the back-forward cache, or held by a native dialog) or runs past 30 s isn't one: its clock ran while nothing was drawn. The same goes for the
 * interactions INP is taken from. INP also says when its interaction began (`times`) and how its time split
 * (`phases`): waiting for the page to take the input, its handlers, and waiting for the next paint.
 * A long frame after a tap or a key also names the element pressed (`target`, as INP's), and every long frame says how
 * its time split (`split`: its tasks before rendering, the rendering's animation-frame and observer callbacks, the
 * browser's style, layout and paint, and of all that the scripts' time) and how many frames (iframes) the page held
 * (`frames`), and whether it was held up outside the page (`outside`): the page's thread was free for most of it. Such
 * frames one after another count once: a browser that draws a page ten times a second isn't ten pauses a second. Where `work` is given (the shell's: workers/dashboard/src/platform/telemetry/react-commits.ts), a long frame and INP also say
 * what React committed in them (`react`: the components updates started at and why, and the ones rendered most).
 *
 * Kept free of imports and of anything outside it: an app's page runs it stringified (inject.ts), the shell as it is
 * (error-filing.ts), which also asks what it answers: whether the page was away in a span, its largest paint so far, the frame limit and
 * the device ("desktop chromium"). workers/dashboard/src/platform/telemetry/timing-watch.ts counts the fast ones too, by the same rules: what the
 * two share is answered from here, never copied.
 */
export function watchSlowSpots(emit: (report: Record<string, unknown>) => void, work?: (start: number, end: number) => unknown): { maxFrameMs: number; wasAway: (start: number, end: number) => boolean; largestPaint: () => { ms: number; route: string; target?: string } | undefined; device: `${"desktop" | "phone"} ${"chromium" | "webkit" | "gecko" | "other"}` } {
  // A frame past this is a clock that ran on while the machine slept or the page was away unseen, not a frame drawn.
  const MAX_FRAME_MS = 30_000;
  const urlShape = (u: string) => (/^(data|blob):/i.test(u) ? `${u.split(":", 1)[0]}:` : u.split(/[?#]/, 1)[0]);
  const PO = globalThis.PerformanceObserver;
  const types = PO?.supportedEntryTypes ?? [];
  const started = performance.now();
  // The browser's own word: behind another of Alto's tabs a page says it is hidden (behind.ts), and the vitals are told once.
  const own = Object.getOwnPropertyDescriptor(Document.prototype, "visibilityState")?.get;
  const seen = (): DocumentVisibilityState => own?.call(document) ?? document.visibilityState;
  // An element's shape: its tag, or the nearest data-slot, role or test id's tag and value, never its text.
  const shape = (el: unknown) => {
    const n = el as Element | null;
    if (!n || typeof n.tagName !== "string") return undefined;
    const named = n.closest?.("[data-slot],[role],[data-testid]");
    const by = named && (["data-slot", "role", "data-testid"].find((a) => named.getAttribute(a)) ?? "");
    return named && by ? `${named.tagName.toLowerCase()}[${by}=${String(named.getAttribute(by)).replace(/[^\w.:-]+/g, "-").slice(0, 40)}]` : n.tagName.toLowerCase();
  };
  // The browser tells of a paint, a press, a frame or a jump once it is over, and the path may have changed since: a press
  // that opens a page, that page's scroll to its top, Back. So each asks here by its own start: the last few paths, each
  // from when it was first there. The browser says so as it changes (the Navigation API); where it doesn't, it is seen at
  // the next act or entry, before anything asks.
  const paths = [{ path: location.pathname, from: -Infinity }];
  const seePath = (from: number) => {
    if (location.pathname !== paths.at(-1)!.path) paths.push({ path: location.pathname, from });
    if (paths.length > 20) paths.shift();
  };
  (window as { navigation?: EventTarget }).navigation?.addEventListener("currententrychange", () => seePath(performance.now()));
  /** The path the page was on at `start`: what began then belongs to it, and in the same millisecond, to the one before (a clock may tell no more). */
  const pathAt = (start: number) => (seePath(performance.now()), (paths.filter((p) => p.from < start).at(-1) ?? paths[0]!).path);
  // Where the browser doesn't say so: Back.
  window.addEventListener("popstate", () => seePath(performance.now()), { capture: true });
  // What the person did last, a run of scrolling as one, with when it began: a page that scrolls as it opens leaves the
  // press that opened it, and a frame in the middle of a scroll isn't the press's before it.
  type Act = { type: PerfReport["interaction"]; from: number; at: number; target?: string };
  const acts: Act[] = [];
  for (const [ev, type] of [["pointerdown", "tap"], ["keydown", "typing"], ["scroll", "scroll"], ["wheel", "scroll"]] as const)
    window.addEventListener(
      ev,
      (e) => {
        // Before the page's own handlers: a path not seen till now was there before this act.
        seePath(e.timeStamp - 1);
        const run = type === "scroll" && acts.at(-1)?.type === type ? acts.pop() : undefined;
        acts.push({ type, from: run && e.timeStamp - run.at < 1000 ? run.from : e.timeStamp, at: e.timeStamp, ...(type !== "scroll" && { target: shape(e.target) }) });
        if (acts.length > 8) acts.shift();
      },
      { capture: true, passive: true },
    );
  /**
   * What the person was doing at `start`: a press right after it (a frame often starts with the pointer's move there), else
   * their last act of the second before, else a scroll right after.
   */
  const actAt = (start: number) => {
    const next = acts.filter((a) => a.from >= start && a.from <= start + 50);
    return next.find((a) => a.type !== "scroll") ?? acts.filter((a) => a.from <= start && start - a.at < 1000).at(-1) ?? next[0];
  };
  const actOf = (start: number) => actAt(start)?.type ?? (start - started < 5000 ? "load" : "idle");
  type Group = Omit<PerfReport, "react"> & { react?: unknown };
  type More = Pick<Group, "target" | "outside" | "scripts" | "blockingMs" | "phases" | "split" | "frames" | "react" | "times"> & { late?: boolean };
  const groups = new Map<string, Group>();
  let flushAt = 0;
  let hour = { start: Date.now(), sent: 0 };
  const flushPerf = () => {
    flushAt = 0;
    if (Date.now() - hour.start >= 3_600_000) hour = { start: Date.now(), sent: 0 };
    const batch = [...groups.values()].sort((a, b) => b.durations[0] - a.durations[0]).slice(0, Math.max(0, Math.min(20, 120 - hour.sent)));
    groups.clear();
    hour.sent += batch.length;
    for (const g of batch) emit(g);
  };
  // The device and the page's state, as fixed words, so a slow frame on a starved machine or a tab just back from the
  // background reads apart from slow code (AUI-1027): "desktop chromium 8 cores 8 GB on battery after hidden". No UA
  // string, no screen size.
  const nav = navigator as Navigator & { deviceMemory?: number; userAgentData?: { mobile?: boolean; brands?: { brand: string }[] }; connection?: { saveData?: boolean }; getBattery?: () => Promise<{ charging: boolean; level: number }> };
  const ua = nav.userAgent;
  // Every iOS browser (Chrome's CriOS, Firefox's FxiOS, Edge's EdgiOS) is WebKit underneath.
  const ios = /\b(iPhone|iPad|iPod)\b|CriOS\/|FxiOS\/|EdgiOS\//.test(ua);
  const engine = ios ? "webkit" : nav.userAgentData?.brands?.some((b) => b.brand === "Chromium") || /Chrome\/|Chromium\//.test(ua) ? "chromium" : /Firefox\//.test(ua) ? "gecko" : /AppleWebKit\//.test(ua) ? "webkit" : "other";
  const form = nav.userAgentData?.mobile ?? /Mobi|iPhone|iPad|Android/.test(ua) ? "phone" : "desktop";
  let power = "";
  try {
    void nav.getBattery?.().then((b) => {
      const read = () => void (power = b.charging ? "" : b.level <= 0.2 ? "battery low" : "on battery");
      read();
      (b as unknown as EventTarget).addEventListener?.("chargingchange", read);
      (b as unknown as EventTarget).addEventListener?.("levelchange", read);
    }, () => {});
  } catch {
    // No battery to read.
  }
  // When the page was last back after being away (not its first load): a frame near it ran the catch-up work
  // of a background tab. Frames (loaf, longtask) and INP's interaction are checked against it, by their own start; LCP
  // and CLS aren't: their time isn't a frame's.
  let shownAt = -Infinity;
  // A frame in another page (an app's in the shell) may be scrolled out of sight there, and then nothing of it is drawn.
  let inSight = true;
  // The spans the page was away (hidden, out of sight, frozen, in the back-forward cache, or held by a native dialog), the last few: a
  // frame that overlaps one ran its clock while nothing was drawn (a hidden tab's throttling, a laptop asleep, a person
  // reading a dialog), so it isn't a slow frame.
  const away: [number, number][] = [];
  let awayFrom: number | undefined = seen() === "hidden" ? 0 : undefined;
  // Hidden and shown again before this ran (a tab opened in the background and picked while it loaded): the browser kept
  // when (Chromium); each entry lasts till the next.
  const shown = performance.getEntriesByType("visibility-state");
  shown.forEach((e, i) => shown[i + 1] && e.name === "hidden" && away.push([e.startTime, shown[i + 1]!.startTime]));
  const leave = () => void (awayFrom ??= performance.now());
  // Back only once it can be seen: a pageshow or resume while still hidden (a tab opened in the background) stays away.
  const back = () => {
    if (awayFrom === undefined || !inSight || seen() !== "visible") return;
    shownAt = performance.now();
    away.push([awayFrom, shownAt]);
    if (away.length > 20) away.shift();
    awayFrom = undefined;
  };
  // A native dialog (alert, confirm, prompt) holds the page's thread while it's open: the frame that opened it timed the
  // person reading it, not slow code (PF-803: ending an agent session's confirm, 1.1 s in one click). It is away too.
  for (const name of ["alert", "confirm", "prompt"] as const) {
    const native = window[name] as (...args: unknown[]) => unknown;
    if (typeof native !== "function") continue;
    (window as unknown as Record<string, unknown>)[name] = (...args: unknown[]) => {
      const from = performance.now();
      try {
        return native.apply(window, args);
      } finally {
        away.push([from, performance.now()]);
        if (away.length > 20) away.shift();
      }
    };
  }
  const wasAway = (start: number, end: number) => (awayFrom !== undefined && end >= awayFrom) || away.some(([from, to]) => start <= to && end >= from);
  addEventListener("visibilitychange", () => (seen() === "hidden" ? leave() : back()), { capture: true });
  for (const [ev, on] of [["freeze", leave], ["pagehide", leave], ["resume", back], ["pageshow", back]] as const) addEventListener(ev, on, { capture: true });
  const deviceOf = (start?: number, end?: number, late?: boolean) =>
    [
      form,
      engine,
      nav.hardwareConcurrency > 0 && `${Math.min(nav.hardwareConcurrency, 256)} cores`,
      typeof nav.deviceMemory === "number" && `${nav.deviceMemory} GB`,
      power,
      nav.connection?.saveData && "save-data",
      start !== undefined && end !== undefined && shownAt >= start - 1000 && shownAt <= end && "after hidden",
      start !== undefined && window.parent === window && !document.hasFocus() && "unfocused",
      late && "shown late",
    ]
      .filter(Boolean)
      .join(" ");
  /** `route`: the path it happened on (pathAt), never the page's now. */
  const addPerf = (source: PerfReport["source"], route: string, ms: number, interaction: PerfReport["interaction"], more: More = {}, start?: number) => {
    if (!(ms >= 50)) return;
    const { late, ...rest } = more;
    const extra = { ...rest, device: start === undefined ? deviceOf() : deviceOf(start, start + ms, late) };
    const key = [source, route, interaction, extra.outside ?? "", extra.target ?? "", extra.scripts?.[0]?.url ?? "", extra.scripts?.[0]?.invoker ?? ""].join("|");
    const g = groups.get(key);
    ms = Math.round(ms);
    if (g) {
      g.count++;
      g.durations = [...g.durations, ms].sort((a, b) => b - a).slice(0, 20);
      if (ms >= g.durations[0]) Object.assign(g, extra);
      g.at = new Date().toISOString();
    } else if (groups.size < 50) groups.set(key, { source, route, interaction, ...extra, count: 1, durations: [ms], at: new Date().toISOString() });
    if (!flushAt) flushAt = setTimeout(flushPerf, 15_000) as unknown as number;
  };
  const watch = (type: string, opts: Record<string, unknown>, each: (e: PerformanceEntry & Record<string, any>) => void) => {
    if (!PO || !types.includes(type)) return;
    try {
      new PO((list) => {
        for (const e of list.getEntries()) {
          try {
            each(e as PerformanceEntry & Record<string, any>);
          } catch {
            // One odd entry never stops the watching.
          }
        }
      }).observe({ type, buffered: true, ...opts });
    } catch {
      // The browser refused it: the rest still run.
    }
  };
  // The frames held up outside the page, one within a second of the last: when the last ended, and the longest told.
  let held = { end: -Infinity, ms: 0 };
  if (types.includes("long-animation-frame")) {
    watch("long-animation-frame", {}, (e) => {
      if (seen() !== "visible" || wasAway(e.startTime, e.startTime + e.duration) || e.duration > MAX_FRAME_MS) return;
      const ran = (e.scripts ?? []) as Record<string, any>[];
      const scripts = ran
        .map((x) => ({ url: x.sourceURL ? urlShape(String(x.sourceURL)) : "inline", ...(x.sourceFunctionName && { fn: String(x.sourceFunctionName) }), ...(x.sourceCharPosition >= 0 && { char: x.sourceCharPosition }), ...(x.invoker && { invoker: urlShape(String(x.invoker)) }), ms: Math.round(x.duration || 0) }))
        .sort((a, b) => b.ms - a.ms)
        .slice(0, 3);
      const from = e.firstUIEventTimestamp > 0 ? e.firstUIEventTimestamp : e.startTime;
      const target = actAt(from)?.target;
      // Where the frame's time went: its tasks until rendering began (renderStart; none: the frame never rendered), the
      // rendering's callbacks until style and layout began (requestAnimationFrame, resize and intersection observers),
      // and the browser's style, layout and paint to the frame's end. A task's time is more than its scripts': input's
      // hit tests and the style and layout they force, parsing. scriptsMs is the scripts' (the browser names only those
      // of 5 ms or more), so the tasks' time past it is the browser's own.
      const end = e.startTime + e.duration;
      const render = e.renderStart > 0 ? e.renderStart : end;
      const layout = e.styleAndLayoutStart > 0 ? e.styleAndLayoutStart : end;
      const split = { tasksMs: Math.round(render - e.startTime), callbacksMs: Math.round(Math.max(0, layout - render)), layoutMs: Math.round(end - layout), scriptsMs: Math.round(ran.reduce((n, x) => n + (x.duration || 0), 0)) };
      // The thread was free for most of it: no task of 50 ms or more ran in it (blockingDuration is what they had past
      // that), and its scripts, callbacks, style and layout are less than half. Then the frame waited for the browser to
      // ask for it: the graphics card had others' to draw, or the window wasn't in front. The frame that waits for the
      // page's first paint isn't one: that waits for the page's own code, and its time is first-paint's.
      const outside = !e.blockingDuration && split.scriptsMs + split.callbacksMs + split.layoutMs < e.duration / 2;
      if (outside && render <= (performance.getEntriesByName("first-paint")[0]?.startTime ?? Infinity)) return;
      if (outside) {
        // Another of the same: only one much longer than those told is told too.
        const same = e.startTime - held.end < 1000;
        const told = same && e.duration <= held.ms * 1.5;
        held = { end, ms: told ? held.ms : e.duration };
        if (told) return;
      }
      // On the screen more than two frames after it was painted: what draws the page was busy (Chromium says both).
      const late = e.presentationTime > 0 && e.presentationTime - e.paintTime > 34;
      const frames = document.getElementsByTagName("iframe").length;
      const react = work?.(e.startTime, end);
      addPerf("loaf", pathAt(from), e.duration, actOf(from), { ...(target && { target }), ...(outside && { outside }), late, ...(scripts.length && { scripts }), ...(e.blockingDuration && { blockingMs: Math.round(e.blockingDuration) }), split, frames, ...(react !== undefined && { react }) }, e.startTime);
    });
  } else
    watch("longtask", {}, (e) => seen() === "visible" && !wasAway(e.startTime, e.startTime + e.duration) && e.duration <= MAX_FRAME_MS && addPerf("longtask", pathAt(e.startTime), e.duration, actOf(e.startTime), {}, e.startTime));
  let lcp: { ms: number; target?: string; route: string } | undefined;
  let lcpDone = false;
  // A page loaded or left in the background, or out of sight, paints its LCP whenever it's shown, minutes later: only
  // count paints from before it was first hidden (web-vitals' rule).
  let firstHidden = seen() === "hidden" ? 0 : (away[0]?.[0] ?? Infinity);
  addEventListener("visibilitychange", () => seen() === "hidden" && (firstHidden = Math.min(firstHidden, performance.now())), { capture: true });
  // Out of sight in the page around it, whatever that one is: the browser tells a frame of another site too.
  if (window.parent !== window && typeof IntersectionObserver === "function")
    new IntersectionObserver((told) => {
      const now = told.at(-1)!;
      // Or its first screen is, where the page scrolls past that itself.
      inSight = now.isIntersecting || (scrollY > 0 && now.boundingClientRect.bottom <= 0);
      if (inSight) return back();
      firstHidden = Math.min(firstHidden, now.time);
      leave();
    }).observe(document.documentElement);
  // The browser goes on until a press in this page. One in a frame of it (an app's, in the shell) is the person's too, and
  // what it brings here (a tab's name) isn't the load's: only the activation, which a frame gives its parents, tells of it.
  const pressed = () => lcpDone || !!(navigator as { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive;
  // What is drawn after a minute isn't the load's either: a page left open that draws something large.
  // Its start is when it was on the screen, which can be after the path changed: it belongs to where it was drawn.
  watch("largest-contentful-paint", {}, (e) => void (!pressed() && e.startTime < firstHidden && e.startTime <= 60_000 && (lcp = { ms: e.startTime, target: shape(e.element), route: pathAt(e.paintTime || e.startTime) })));
  // An interaction is several events (pointerdown, pointerup, click) with one id: its longest event names it and is its
  // time. The events that ran before the same paint (a pointerup's frame also runs the click) say how that time split.
  type Input = { ms: number; route: string; target?: string; start: number; handlersFrom: number; handlersTo: number; react?: unknown };
  type Ran = { end: number; from: number; to: number };
  const inputs = new Map<number, Input & { ran: Ran[] }>();
  watch("event", { durationThreshold: 40 }, (e) => {
    if (!e.interactionId) return;
    lcpDone = true;
    const was = inputs.get(e.interactionId);
    const ran = [...(was?.ran ?? []), { end: e.startTime + e.duration, from: e.processingStart, to: e.processingEnd }].slice(-8);
    // React's work is read as the entry comes, a moment after its paint: INP is told as the page hides, long after.
    const longest = !was || e.duration > was.ms ? { ms: e.duration, target: `${e.name}${shape(e.target) ? ` ${shape(e.target)}` : ""}`, start: e.startTime, react: work?.(e.startTime, e.startTime + e.duration) } : was;
    // An event's end is its paint, to 8 ms (the browser rounds durations so).
    const paint = ran.filter((r) => Math.abs(r.end - (longest.start + longest.ms)) <= 8);
    const same = paint.length ? paint : ran.slice(-1);
    inputs.set(e.interactionId, { ms: longest.ms, route: was?.route ?? pathAt(e.startTime), target: longest.target, start: longest.start, react: longest.react, handlersFrom: Math.min(...same.map((r) => r.from)), handlersTo: Math.max(...same.map((r) => r.to)), ran });
    if (inputs.size > 500) inputs.delete(inputs.keys().next().value!);
  });
  let cls = { value: 0, route: "" };
  let burst = { value: 0, start: 0, last: 0 };
  // What moves as its place in Alto does (a tab shown, a panel opened beside it) is no jump: browsers leave that out for a
  // window that changes size, and not for a frame.
  let size = "";
  let sizedAt = -Infinity;
  const sized = (at: number) => {
    size = `${innerWidth} ${innerHeight}`;
    sizedAt = at;
  };
  sized(-Infinity);
  window.addEventListener("resize", () => sized(performance.now()), { passive: true });
  watch("layout-shift", {}, (e) => {
    // The first shift comes before the event does.
    if (size !== `${innerWidth} ${innerHeight}`) sized(e.startTime);
    if (e.hadRecentInput || e.startTime - sizedAt < 500) return;
    burst = burst.value && e.startTime - burst.last < 1000 && e.startTime - burst.start < 5000 ? { value: burst.value + e.value, start: burst.start, last: e.startTime } : { value: e.value, start: e.startTime, last: e.startTime };
    if (burst.value > cls.value) cls = { value: burst.value, route: pathAt(e.startTime) };
  });
  let vitalsTold = false;
  const tellVitals = () => {
    if (!vitalsTold) {
      vitalsTold = true;
      if (lcp && lcp.ms >= 2500) addPerf("lcp", lcp.route, lcp.ms, "load", lcp.target ? { target: lcp.target } : {});
      // One whose paint came while the page was away timed the time away, as a frame would. A page hidden before its
      // paint ends the event at the hide, a moment before the hide is seen here: within 50 ms of it is away too.
      const worst = [...inputs.values()].filter((i) => !wasAway(i.start, i.start + i.ms + 50)).sort((a, b) => b.ms - a.ms);
      const inp = worst[Math.min(worst.length - 1, Math.floor(worst.length / 50))];
      if (inp && inp.ms >= 200) {
        const inputMs = Math.round(Math.max(0, inp.handlersFrom - inp.start));
        const handlersMs = Math.round(Math.max(0, inp.handlersTo - inp.handlersFrom));
        const phases = { inputMs, handlersMs, paintMs: Math.max(0, Math.round(inp.ms) - inputMs - handlersMs) };
        const times = [new Date(performance.timeOrigin + inp.start).toISOString()];
        addPerf("inp", inp.route, inp.ms, /key|input/.test(inp.target ?? "") ? "typing" : "tap", { ...(inp.target && { target: inp.target }), phases, times, ...(inp.react !== undefined && { react: inp.react }) }, inp.start);
      }
      if (cls.value >= 0.1) addPerf("cls", cls.route, cls.value * 1000, "load");
    }
    clearTimeout(flushAt);
    flushPerf();
  };
  for (const ev of ["pointerdown", "keydown"]) window.addEventListener(ev, () => void (lcpDone = true), { capture: true, passive: true, once: true });
  document.addEventListener("visibilitychange", () => seen() === "hidden" && tellVitals());
  window.addEventListener("pagehide", tellVitals);
  return { maxFrameMs: MAX_FRAME_MS, wasAway, largestPaint: () => lcp, device: `${form} ${engine}` };
}
