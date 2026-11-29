// One app's page inside another's (appos.embed): the Board's composer in Blueprints, say. The shell runs it, not the
// app that shows it: the page is a frame of its own app, booted and served as any of that app's frames are (its own
// origin, storage, files and grants), laid over the slot the showing app keeps for it. So the showing app never holds
// the other app's frame (it can't navigate it, read it or cover it), and the other app sees nothing of the showing
// app's but the selection it hands over (appos.setSelection), stamped with who it came from.
//
// The showing app's side (its frame, `host`), over postMessage (docs/host-contract.md, "The shell and an app's page"):
//
//   appos:embed { id, app, path, rect }   show the page at `path` of the app with DID `app` over `rect` (CSS px of
//                                         the frame's viewport), or move it there; another app or path starts again
//   appos:embed-end { id }                take it away
//   appos:selection { selection }         what is selected in it now ({ address, lines?, text }, or null): every page
//                                         it shows gets it, with { did, name } of the app
//   shell -> app: appos:embed-size { id, height }, the shown page's height, which its slot takes
//
// A page is shown only where its app lists its path in appos.embeddable: the app decides which of its pages make sense
// inside another app's. One level: a shown page shows no other app's. The pages go with the showing app's document
// (a reload, a new page) and with its frame.
import { appForLaunch } from "./updates";
import { listApps, type InstalledApp } from "./apps";
import { liveFilesOf } from "./live-files";
import { grantsOf } from "./permissions";
import { pushLog } from "./logs";
import { BASE_FRAME_ALLOW, frameAllow } from "./swbn/manifest";
import type { launch as Launch } from "./sandbox";

/** What is selected in an app, as it hands it over (appos.setSelection). */
export type Selection = {
  /** Where the text is: the file's address, or the app's own link to the document in it. */
  address: string;
  /** The first and last line of it there, counting from 1. */
  lines?: [number, number];
  text: string;
};
/** A selection as a shown page gets it: with the app it is in. */
export type EmbeddedSelection = Selection & { app: { did: string; name: string } };

/** What launch() needs to run a frame as a shown page: who shows it, the selection there, and its height going back. */
export type EmbedOf = {
  by: { did: string; name: string };
  selection: { get(): EmbeddedSelection | null; subscribe(fn: () => void): () => void };
  onSize(height: number): void;
};

export type Rect = { x: number; y: number; width: number; height: number };

/** How many pages one frame shows at once. */
const MAX_EMBEDS = 4;
/** The most of a selection's text that goes, and the longest address. */
export const MAX_SELECTION = 20_000;
const MAX_ADDRESS = 2048;
/** A coordinate or size past this is no layout. */
const MAX_PX = 100_000;

/** A selection as an app sent it, checked; null for nothing selected or anything malformed. */
export function readSelection(v: unknown): Selection | null {
  if (!v || typeof v !== "object") return null;
  const s = v as Record<string, unknown>;
  if (typeof s.address !== "string" || !s.address || s.address.length > MAX_ADDRESS || /[\u0000-\u001f\u007f]/.test(s.address)) return null;
  if (typeof s.text !== "string" || !s.text.trim()) return null;
  const l = s.lines;
  const lines =
    Array.isArray(l) && l.length === 2 && l.every((n) => Number.isSafeInteger(n) && (n as number) >= 1) && (l[0] as number) <= (l[1] as number)
      ? ([l[0], l[1]] as [number, number])
      : undefined;
  return { address: s.address, ...(lines && { lines }), text: s.text.slice(0, MAX_SELECTION) };
}

/** A slot's box as an app sent it, checked. */
export function readRect(v: unknown): Rect | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  const at = (n: unknown) => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= MAX_PX;
  if (!at(r.x) || !at(r.y) || !at(r.width) || !at(r.height) || (r.width as number) < 0 || (r.height as number) < 0) return null;
  return { x: r.x as number, y: r.y as number, width: r.width as number, height: r.height as number };
}

/** Whether `path` (with a query, maybe) is one of the pages the app lists in appos.embeddable. */
export function embeddable(app: Pick<InstalledApp, "embeddable">, path: string): boolean {
  if (!path.startsWith("/") || path.startsWith("//") || path.startsWith("/\\") || path.length > 2048) return false;
  let pathname: string;
  try {
    pathname = new URL(path, "https://app.invalid").pathname;
  } catch {
    return false;
  }
  return !!app.embeddable?.includes(pathname);
}

/**
 * The pages frame `host` (app `app`'s, on `origin`) shows: its appos:embed, appos:embed-end and appos:selection go to
 * `handle`; `reset` when its document goes; `dispose` with the frame. `launchFrame` is sandbox.ts's launch().
 */
export function serveEmbeds(host: HTMLIFrameElement, app: InstalledApp, origin: string, launchFrame: typeof Launch) {
  // Over the frame, its size and place: the pages are clipped to it and hidden with it.
  const layer = document.createElement("div");
  layer.className = "app-embeds";
  host.after(layer);
  const fit = () =>
    Object.assign(layer.style, { left: `${host.offsetLeft}px`, top: `${host.offsetTop}px`, width: `${host.offsetWidth}px`, height: `${host.offsetHeight}px` });
  const sizes = new ResizeObserver(fit);
  sizes.observe(host);
  fit();

  const by = { did: app.bundleId, name: app.name };
  let selection: EmbeddedSelection | null = null;
  const heard = new Set<() => void>();
  const selected = {
    get: () => selection,
    subscribe(fn: () => void) {
      heard.add(fn);
      return () => void heard.delete(fn);
    },
  };

  type Shown = { frame: HTMLIFrameElement; app: string; path: string; stop?: () => void };
  const shown = new Map<string, Shown>();
  const post = (msg: Record<string, unknown>) => host.contentWindow?.postMessage(msg, origin);
  const place = (frame: HTMLIFrameElement, r: Rect) =>
    Object.assign(frame.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.width}px`, height: `${r.height}px` });
  const end = (id: string) => {
    const s = shown.get(id);
    if (!s) return;
    shown.delete(id);
    s.stop?.();
    s.frame.remove();
  };

  const start = async (id: string, s: Shown) => {
    const refuse = (why: string) => {
      pushLog(app.id, { level: "error", text: `The page ${s.path} of ${s.app} didn't show: ${why}`, time: Date.now() });
      if (shown.get(id) === s) end(id);
    };
    const listed = (await listApps()).find((a) => a.bundleId === s.app);
    const target = listed && (await appForLaunch(listed.id));
    if (!target) return refuse("that app isn't on this device.");
    if (!embeddable(target, s.path)) return refuse(`${target.name} doesn't list that page in appos.embeddable.`);
    const [grants, files] = await Promise.all([grantsOf(target.bundleId), liveFilesOf(target.id)]);
    if (shown.get(id) !== s) return;
    s.frame.title = target.name;
    s.frame.allow = [...BASE_FRAME_ALLOW, ...(grants.microphone === "granted" ? ["microphone"] : []), ...frameAllow(target.permissions)].join("; ");
    // The app's file the person opened last here (none: the page runs without one); never a new one.
    s.stop = launchFrame(
      s.frame,
      target,
      { onError: refuse, onAppLoaded: () => s.frame.classList.add("loaded"), onHide: () => s.frame.classList.remove("loaded") },
      { startPath: s.path, liveFile: files[0], embed: { by, selection: selected, onSize: (height) => post({ type: "appos:embed-size", id, height }) } },
    );
  };

  return {
    handle(data: Record<string, unknown>) {
      const id = typeof data.id === "string" && data.id.length <= 64 ? data.id : undefined;
      if (data.type === "appos:selection") {
        const s = readSelection(data.selection);
        selection = s && { ...s, app: by };
        for (const fn of [...heard]) fn();
        return;
      }
      if (!id) return;
      if (data.type === "appos:embed-end") return end(id);
      const rect = readRect(data.rect);
      if (typeof data.app !== "string" || typeof data.path !== "string" || !rect) return;
      const had = shown.get(id);
      if (had && (had.app !== data.app || had.path !== data.path)) end(id);
      const now = shown.get(id);
      if (now) return place(now.frame, rect);
      if (shown.size >= MAX_EMBEDS) return;
      const frame = document.createElement("iframe");
      frame.className = "app-embed";
      place(frame, rect);
      layer.append(frame);
      const s: Shown = { frame, app: data.app, path: data.path };
      shown.set(id, s);
      void start(id, s).catch((e: unknown) => {
        pushLog(app.id, { level: "error", text: `The page ${s.path} of ${s.app} didn't show: ${e instanceof Error ? e.message : String(e)}`, time: Date.now() });
        if (shown.get(id) === s) end(id);
      });
    },
    /** The frame's document went (a reload, another page): its pages and its selection go with it. */
    reset() {
      for (const id of [...shown.keys()]) end(id);
      if (selection) {
        selection = null;
        for (const fn of [...heard]) fn();
      }
    },
    dispose() {
      this.reset();
      sizes.disconnect();
      layer.remove();
    },
  };
}
