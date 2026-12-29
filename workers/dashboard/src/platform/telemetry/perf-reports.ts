// Slow spots in app pages and in the shell, filed where someone can see them: an app's page sends alto:perf-report
// (the sandbox's script does: long animation frames or long tasks of 50 ms or more, and its web vitals past good), and
// the shell sends its own; the shell files each with the Alto cloud's log under the app it ran in that frame (its DID
// and the version it ran, never what the page says it is), or "alto-shell". Times, element shapes, script URLs
// without queries, components' names in the code and the page's path: never what people wrote.
//
// The wire (POST /api/cloud/perf-reports): { app, version?, reports: [PerfReport] } at most MAX_PERF → 202 { kept }.
// Pure but the sending: the cloud worker reads the wire with readPerfReports; the shell's sending is error-filing.ts.

/** One group of slow frames (or one vital) since the last batch, as nomOS's perf groups take it. */
export interface PerfReport {
  /** event: one action the shell timed whole (its target names it in fixed words: "remove app: off Home", a tap; "erase removed app: load", behind the page). */
  source: "loaf" | "longtask" | "event" | "lcp" | "inp" | "cls";
  route: string;
  interaction: "scroll" | "tap" | "typing" | "drag" | "load" | "idle";
  target?: string;
  count: number;
  /** Each frame's ms, longest first (CLS in thousandths). */
  durations: number[];
  /** A long frame's: held up outside the page, whose thread was free for most of it (slow-spots.ts). A group of its own. */
  outside?: true;
  scripts?: { url: string; fn?: string; char?: number; invoker?: string; ms: number }[];
  blockingMs?: number;
  /** INP's: how its time split, waiting for the page to take the input, its handlers, and waiting for the next paint. */
  phases?: { inputMs: number; handlersMs: number; paintMs: number };
  /**
   * A long frame's: how its time split, its tasks before rendering, the rendering's callbacks, and style, layout and
   * paint; and the time of the scripts in it (of 5 ms or more, the ones the browser names).
   */
  split?: { tasksMs: number; callbacksMs: number; layoutMs: number; scriptsMs: number };
  /** A long frame's: how many frames (iframes) the page held; the shell's are its apps'. */
  frames?: number;
  /**
   * The shell's long frames and INP: what React committed in it (react-commits.ts), its commits, the components they
   * rendered, the biggest updates by the component each started at and why ("mount", "props", "state 1,3",
   * "context"), and the components rendered most. Names in the code's words only.
   */
  react?: PerfReact;
  /** When each frame was (INP: its interaction began), oldest first. */
  times?: string[];
  /** The device and the page's state in fixed words (slow-spots.ts): "desktop chromium 8 cores 8 GB on battery after hidden". */
  device?: string;
  at: string;
}

export type PerfReact = { commits: number; rendered: number; updates?: { name: string; why: string; rendered: number }[]; drawn?: { name: string; rendered: number }[] };

export const MAX_PERF = 20;
export const MAX_PERF_BYTES = 32 * 1024;
const SOURCES = new Set(["loaf", "longtask", "event", "lcp", "inp", "cls"]);
const INTERACTIONS = new Set(["scroll", "tap", "typing", "drag", "load", "idle"]);
const VERSION_RE = /^[\w.+-]{1,40}$/;

const text = (v: unknown, max: number) => (typeof v === "string" && v && v.length <= max && !/[\n\r]/.test(v) ? v : undefined);
const num = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v) : undefined);
const path = (v: unknown) => (typeof v === "string" && v.startsWith("/") ? v.split(/[?#]/, 1)[0].slice(0, 200) : undefined);
const url = (v: unknown) => (typeof v === "string" && v ? (/^(data|blob):/i.test(v) ? `${v.split(":", 1)[0]}:` : v.split(/[?#]/, 1)[0].slice(0, 300)) : undefined);

const count = (v: unknown, max: number) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? Math.min(v, max) : undefined);
const NAME_RE = /^[\w$.?]{1,60}$/;
const WHY_RE = /^(mount|props|context|state( \d{1,4}(,\d{1,4}){0,3})?)$/;

/** A frame's React work as it may be kept (as nomOS's cleanPerfReact keeps it): at most 3 updates and 5 drawn; else undefined. */
function cleanReact(raw: unknown): PerfReact | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const commits = count(r.commits, 10_000);
  const rendered = count(r.rendered, 1_000_000);
  if (commits === undefined || rendered === undefined) return undefined;
  const updates = (Array.isArray(r.updates) ? r.updates : []).flatMap((u: Record<string, unknown> | null) => {
    const n = count(u?.rendered, 1_000_000);
    return typeof u?.name === "string" && NAME_RE.test(u.name) && typeof u.why === "string" && WHY_RE.test(u.why) && n !== undefined ? [{ name: u.name, why: u.why, rendered: n }] : [];
  }).slice(0, 3);
  const drawn = (Array.isArray(r.drawn) ? r.drawn : []).flatMap((d: Record<string, unknown> | null) => {
    const n = count(d?.rendered, 1_000_000);
    return typeof d?.name === "string" && NAME_RE.test(d.name) && n !== undefined ? [{ name: d.name, rendered: n }] : [];
  }).slice(0, 5);
  return { commits, rendered, ...(updates.length && { updates }), ...(drawn.length && { drawn }) };
}

/** A version as a report may carry it, or undefined. */
export const reportVersion = (v: unknown): string | undefined => (typeof v === "string" && VERSION_RE.test(v) ? v : undefined);

/** A page's report as the shell files it, its fields checked and clipped; undefined when it isn't one. */
export function cleanPerfReport(raw: unknown): PerfReport | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const source = SOURCES.has(r.source as string) ? (r.source as PerfReport["source"]) : undefined;
  const interaction = INTERACTIONS.has(r.interaction as string) ? (r.interaction as PerfReport["interaction"]) : undefined;
  const route = path(r.route);
  const durations = (Array.isArray(r.durations) ? r.durations : []).map((d) => num(d, 600_000)).filter((d): d is number => d !== undefined && d >= 50).sort((a, b) => b - a).slice(0, 20);
  if (!source || !interaction || !route || !durations.length) return undefined;
  const count = Math.max(durations.length, Math.min(num(r.count, 10_000) ?? 1, 10_000));
  const scripts = (Array.isArray(r.scripts) ? r.scripts : []).flatMap((s: Record<string, unknown> | null) => {
    const u = url(s?.url);
    const ms = num(s?.ms, 600_000);
    if (!u || ms === undefined) return [];
    const fn = text(s?.fn, 120);
    const char = num(s?.char, 1e9);
    const invoker = url(s?.invoker);
    return [{ url: u, ...(fn && { fn }), ...(char !== undefined && { char }), ...(invoker && { invoker: invoker.slice(0, 200) }), ms }];
  }).slice(0, 3);
  const target = text(r.target, 120);
  const blockingMs = num(r.blockingMs, 600_000);
  const p = r.phases as Record<string, unknown> | undefined;
  const phases = p && typeof p === "object" ? { inputMs: num(p.inputMs, 600_000), handlersMs: num(p.handlersMs, 600_000), paintMs: num(p.paintMs, 600_000) } : undefined;
  const sp = r.split as Record<string, unknown> | undefined;
  const split = sp && typeof sp === "object" ? { tasksMs: num(sp.tasksMs, 600_000), callbacksMs: num(sp.callbacksMs, 600_000), layoutMs: num(sp.layoutMs, 600_000), scriptsMs: num(sp.scriptsMs, 600_000) } : undefined;
  const frames = num(r.frames, 1000);
  const react = cleanReact(r.react);
  const times = (Array.isArray(r.times) ? r.times : []).flatMap((t) => (typeof t === "string" && !Number.isNaN(Date.parse(t)) ? [new Date(t).toISOString()] : [])).slice(-20);
  const device = typeof r.device === "string" && /^[\w .-]{1,80}$/.test(r.device) ? r.device : undefined;
  const at = typeof r.at === "string" && !Number.isNaN(Date.parse(r.at)) ? new Date(r.at).toISOString() : new Date().toISOString();
  return { source, route, interaction, ...(target && { target }), ...(r.outside === true && { outside: true as const }), count, durations, ...(scripts.length && { scripts }), ...(blockingMs && { blockingMs }), ...(phases && phases.inputMs !== undefined && phases.handlersMs !== undefined && phases.paintMs !== undefined && { phases: phases as PerfReport["phases"] }), ...(split && split.tasksMs !== undefined && split.callbacksMs !== undefined && split.layoutMs !== undefined && split.scriptsMs !== undefined && { split: split as PerfReport["split"] }), ...(frames !== undefined && { frames }), ...(react && { react }), ...(times.length && { times }), ...(device && { device }), at };
}

/** A request's `{ app, version?, reports }` reports, checked: undefined unless an array of at most MAX_PERF; the rest dropped. */
export function readPerfReports(body: unknown): PerfReport[] | undefined {
  const list = (body as { reports?: unknown } | null)?.reports;
  if (!Array.isArray(list) || list.length > MAX_PERF) return undefined;
  return list.flatMap((r) => cleanPerfReport(r) ?? []);
}

/** Where a batch goes: the app (a DID, an app from a URL's urlAppReportId, or SHELL_APP) and the version the shell ran. */
export interface PerfDest {
  app: string;
  version?: string;
}

/**
 * Files reports by app and version, in batches: the first FIRST_MS after it came, at most MAX_PERF a request, and at
 * most MAX_PER_HOUR a tab an hour (a page that janks all day costs a request every few seconds at worst). `flushNow`
 * sends all held at once, for a page that hides. A failed send drops its batch.
 */
export function perfFiler(send: (dest: PerfDest, reports: PerfReport[]) => Promise<unknown>) {
  const FIRST_MS = 15_000;
  const MAX_PER_HOUR = 240;
  const held = new Map<string, { dest: PerfDest; reports: PerfReport[] }>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let hour = { start: Date.now(), sent: 0 };
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    if (Date.now() - hour.start >= 3_600_000) hour = { start: Date.now(), sent: 0 };
    for (const { dest, reports } of held.values()) {
      for (let i = 0; i < reports.length; i += MAX_PERF) {
        const batch = reports.slice(i, i + MAX_PERF).slice(0, Math.max(0, MAX_PER_HOUR - hour.sent));
        if (!batch.length) break;
        hour.sent += batch.length;
        send(dest, batch).catch(() => {});
      }
    }
    held.clear();
  };
  const file = (dest: PerfDest, raw: unknown) => {
    const report = cleanPerfReport(raw);
    if (!report) return;
    const key = `${dest.app}\n${dest.version ?? ""}`;
    const at = held.get(key) ?? held.set(key, { dest, reports: [] }).get(key)!;
    if (at.reports.length >= 100) return;
    at.reports.push(report);
    timer ??= setTimeout(flush, FIRST_MS);
  };
  return { file, flushNow: flush };
}
