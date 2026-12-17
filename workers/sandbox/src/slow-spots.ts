/**
 * A page's slow spots, each group handed to `emit` (workers/dashboard/src/lib/perf-reports.ts PerfReport): long
 * animation frames (Chromium; else long tasks) of 50 ms or more, with the scripts that ran in them and what the person
 * was doing (tap, typing, scroll; `load` in the first 5 s, else `idle`), and the web vitals past good (LCP 2.5 s, INP
 * 200 ms, CLS 0.1 in thousandths) once, as the page hides. Gathered by what they share and handed on every 15 s at
 * most, 20 groups at a time and 120 an hour. Times, element shapes (tag and data-slot or role, never text) and script
 * URLs without queries only, and the device and page state as fixed words (`device`: cores, memory, browser engine and
 * form, power, and whether the frame came as the page was hidden or shown).
 *
 * Kept free of imports and of anything outside it: an app's page runs it stringified (inject.ts), the shell as it is
 * (error-filing.ts).
 */
export function watchSlowSpots(emit: (report: Record<string, unknown>) => void): void {
  const urlShape = (u: string) => (/^(data|blob):/i.test(u) ? `${u.split(":", 1)[0]}:` : u.split(/[?#]/, 1)[0]);
  const PO = globalThis.PerformanceObserver;
  const types = PO?.supportedEntryTypes ?? [];
  const started = performance.now();
  let lastAct: { type: string; at: number } | undefined;
  for (const [ev, type] of [["pointerdown", "tap"], ["keydown", "typing"], ["scroll", "scroll"], ["wheel", "scroll"]] as const)
    window.addEventListener(ev, (e) => void (lastAct = { type, at: e.timeStamp }), { capture: true, passive: true });
  const actOf = (start: number) => (lastAct && start - lastAct.at < 1000 && start >= lastAct.at - 50 ? lastAct.type : start - started < 5000 ? "load" : "idle");
  type Group = { source: string; route: string; interaction: string; target?: string; count: number; durations: number[]; scripts?: unknown[]; blockingMs?: number; device?: string; at: string };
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
  // When the page was last shown again after being hidden (not its first load): a frame near it ran the catch-up work
  // of a background tab. Only frames (loaf, longtask) are checked against it, by their own start: a vital's time isn't a frame's.
  let shownAt = -Infinity;
  let hidden = document.visibilityState === "hidden";
  addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "hidden") hidden = true;
      else if (hidden) {
        hidden = false;
        shownAt = performance.now();
      }
    },
    { capture: true },
  );
  const deviceOf = (start?: number, end?: number) =>
    [
      form,
      engine,
      nav.hardwareConcurrency > 0 && `${Math.min(nav.hardwareConcurrency, 256)} cores`,
      typeof nav.deviceMemory === "number" && `${nav.deviceMemory} GB`,
      power,
      nav.connection?.saveData && "save-data",
      start !== undefined && end !== undefined && shownAt >= start - 1000 && shownAt <= end && "after hidden",
    ]
      .filter(Boolean)
      .join(" ");
  const addPerf = (source: string, ms: number, interaction: string, more: { target?: string; scripts?: { url: string; ms: number; invoker?: string }[]; blockingMs?: number } = {}, start?: number) => {
    if (!(ms >= 50)) return;
    const extra = { ...more, device: start === undefined ? deviceOf() : deviceOf(start, start + ms) };
    const route = location.pathname;
    const key = [source, route, interaction, extra.target ?? "", extra.scripts?.[0]?.url ?? "", extra.scripts?.[0]?.invoker ?? ""].join("|");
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
  const shape = (el: unknown) => {
    const n = el as Element | null;
    if (!n || typeof n.tagName !== "string") return undefined;
    const named = n.closest?.("[data-slot],[role],[data-testid]");
    const by = named && (["data-slot", "role", "data-testid"].find((a) => named.getAttribute(a)) ?? "");
    return named && by ? `${named.tagName.toLowerCase()}[${by}=${String(named.getAttribute(by)).replace(/[^\w.:-]+/g, "-").slice(0, 40)}]` : n.tagName.toLowerCase();
  };
  if (types.includes("long-animation-frame")) {
    watch("long-animation-frame", {}, (e) => {
      if (document.visibilityState !== "visible") return;
      const scripts = ((e.scripts ?? []) as Record<string, any>[])
        .map((x) => ({ url: x.sourceURL ? urlShape(String(x.sourceURL)) : "inline", ...(x.sourceFunctionName && { fn: String(x.sourceFunctionName) }), ...(x.sourceCharPosition >= 0 && { char: x.sourceCharPosition }), ...(x.invoker && { invoker: urlShape(String(x.invoker)) }), ms: Math.round(x.duration || 0) }))
        .sort((a, b) => b.ms - a.ms)
        .slice(0, 3);
      addPerf("loaf", e.duration, actOf(e.firstUIEventTimestamp > 0 ? e.firstUIEventTimestamp : e.startTime), { ...(scripts.length && { scripts }), ...(e.blockingDuration && { blockingMs: Math.round(e.blockingDuration) }) }, e.startTime);
    });
  } else watch("longtask", {}, (e) => document.visibilityState === "visible" && addPerf("longtask", e.duration, actOf(e.startTime), {}, e.startTime));
  let lcp: { ms: number; target?: string } | undefined;
  let lcpDone = false;
  // A page loaded or left in the background paints its LCP whenever it's shown, minutes later: only count paints from
  // before it was first hidden (web-vitals' rule).
  let firstHidden = document.visibilityState === "hidden" ? 0 : Infinity;
  addEventListener("visibilitychange", () => document.visibilityState === "hidden" && (firstHidden = Math.min(firstHidden, performance.now())), { capture: true });
  watch("largest-contentful-paint", {}, (e) => void (!lcpDone && e.startTime < firstHidden && (lcp = { ms: e.startTime, target: shape(e.element) })));
  const inputs = new Map<number, { ms: number; target?: string }>();
  watch("event", { durationThreshold: 40 }, (e) => {
    if (!e.interactionId) return;
    lcpDone = true;
    const was = inputs.get(e.interactionId);
    if (!was || e.duration > was.ms) inputs.set(e.interactionId, { ms: e.duration, target: `${e.name}${shape(e.target) ? ` ${shape(e.target)}` : ""}` });
    if (inputs.size > 500) inputs.delete(inputs.keys().next().value!);
  });
  let cls = 0;
  let burst = { value: 0, start: 0, last: 0 };
  watch("layout-shift", {}, (e) => {
    if (e.hadRecentInput) return;
    burst = burst.value && e.startTime - burst.last < 1000 && e.startTime - burst.start < 5000 ? { value: burst.value + e.value, start: burst.start, last: e.startTime } : { value: e.value, start: e.startTime, last: e.startTime };
    cls = Math.max(cls, burst.value);
  });
  let vitalsTold = false;
  const tellVitals = () => {
    if (!vitalsTold) {
      vitalsTold = true;
      if (lcp && lcp.ms >= 2500) addPerf("lcp", lcp.ms, "load", lcp.target ? { target: lcp.target } : {});
      const worst = [...inputs.values()].sort((a, b) => b.ms - a.ms);
      const inp = worst[Math.min(worst.length - 1, Math.floor(worst.length / 50))];
      if (inp && inp.ms >= 200) addPerf("inp", inp.ms, /key|input/.test(inp.target ?? "") ? "typing" : "tap", inp.target ? { target: inp.target } : {});
      if (cls >= 0.1) addPerf("cls", cls * 1000, "load");
    }
    clearTimeout(flushAt);
    flushPerf();
  };
  for (const ev of ["pointerdown", "keydown"]) window.addEventListener(ev, () => void (lcpDone = true), { capture: true, passive: true, once: true });
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && tellVitals());
  window.addEventListener("pagehide", tellVitals);
}
