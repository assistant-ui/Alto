// One app's page inside another's (appos.embed): the Board's composer in Blueprints, say. The shell runs it, not the
// app that shows it: the page is a frame of its own app, booted and served as any of that app's frames are (its own
// origin, storage, files and grants), laid over the slot the showing app keeps for it. So the showing app never holds
// the other app's frame (it can't navigate it, read it or cover it), and the other app sees nothing of the showing
// app's but the selection it hands over (appos.setSelection), stamped with who it came from.
//
// The showing app's side (its frame, `host`), over postMessage:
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
//
// It imports nothing: `pnpm host:kit --web-out` ships this file as it is to a shell outside appOS (nomOS's dashboard),
// which passes in what differs (EmbedShell): how it finds an app, how it starts a page's frame, and where a page that
// didn't show is reported.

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

/**
 * `path` (with a query, maybe) as the URL reads it, when its page is one the app lists in appos.embeddable; else
 * undefined. What is checked is what is shown: the frame gets this, never `path` as the app spelled it.
 */
export function embeddable(app: { embeddable?: string[] }, path: string): string | undefined {
  if (!path.startsWith("/") || path.startsWith("//") || path.startsWith("/\\") || path.length > 2048) return undefined;
  let url: URL;
  try {
    url = new URL(path, "https://app.invalid");
  } catch {
    return undefined;
  }
  return url.origin === "https://app.invalid" && app.embeddable?.includes(url.pathname) ? url.pathname + url.search : undefined;
}

/** What a shell gives serveEmbeds. */
export type EmbedShell<App extends { embeddable?: string[] }> = {
  /** The app with this DID, with its appos.embeddable; null when this shell has none to show. */
  find(did: string): Promise<App | null>;
  /**
   * Starts the frame of `app`'s page at `path` in `box`, as a page `embed` shows. `loaded(on)` shows or hides the box;
   * `fail(why)` takes it away. Answers how to stop it.
   */
  mount(box: HTMLDivElement, app: App, path: string, embed: EmbedOf, on: { loaded(on: boolean): void; fail(why: string): void }): Promise<() => void> | (() => void);
  /** A page that didn't show, in a line. */
  report(text: string): void;
};

/**
 * The pages frame `host` (of app `by`) shows: its appos:embed, appos:embed-end and appos:selection go to `handle`;
 * `reset` when its document goes; `dispose` with the frame. `post` sends to the frame.
 */
export function serveEmbeds<App extends { embeddable?: string[] }>(host: HTMLIFrameElement, by: { did: string; name: string }, post: (msg: Record<string, unknown>) => void, shell: EmbedShell<App>) {
  // Over the frame, its size and place: the pages are clipped to it.
  const layer = document.createElement("div");
  layer.className = "app-embeds";
  Object.assign(layer.style, { position: "absolute", overflow: "hidden", pointerEvents: "none" });
  host.after(layer);
  const fit = () =>
    Object.assign(layer.style, { left: `${host.offsetLeft}px`, top: `${host.offsetTop}px`, width: `${host.offsetWidth}px`, height: `${host.offsetHeight}px` });
  const sizes = new ResizeObserver(fit);
  sizes.observe(host);
  fit();

  let selection: EmbeddedSelection | null = null;
  const heard = new Set<() => void>();
  const selected = {
    get: () => selection,
    subscribe(fn: () => void) {
      heard.add(fn);
      return () => void heard.delete(fn);
    },
  };

  type Shown = { box: HTMLDivElement; app: string; path: string; stop?: () => void };
  const shown = new Map<string, Shown>();
  const place = (box: HTMLDivElement, r: Rect) => Object.assign(box.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.width}px`, height: `${r.height}px` });
  const end = (id: string) => {
    const s = shown.get(id);
    if (!s) return;
    shown.delete(id);
    s.stop?.();
    s.box.remove();
  };
  const failed = (id: string, s: Shown, why: string) => {
    shell.report(`The page ${s.path} of ${s.app} didn't show in ${by.name}: ${why}`);
    if (shown.get(id) === s) end(id);
  };

  const start = async (id: string, s: Shown) => {
    const fail = (why: string) => failed(id, s, why);
    const app = await shell.find(s.app);
    if (shown.get(id) !== s) return;
    if (!app) return fail("that app isn't here.");
    const path = embeddable(app, s.path);
    if (!path) return fail("that app doesn't list the page in appos.embeddable.");
    const onSize = (height: number) => void (shown.get(id) === s && post({ type: "appos:embed-size", id, height }));
    const loaded = (on: boolean) => {
      s.box.style.visibility = on ? "visible" : "hidden";
      s.box.classList.toggle("loaded", on);
    };
    const stop = await shell.mount(s.box, app, path, { by, selection: selected, onSize }, { loaded, fail });
    if (shown.get(id) !== s) return stop();
    s.stop = stop;
  };

  return {
    handle(data: Record<string, unknown>) {
      if (data.type === "appos:selection") {
        const s = readSelection(data.selection);
        selection = s && { ...s, app: by };
        for (const fn of [...heard]) fn();
        return;
      }
      const id = typeof data.id === "string" && data.id.length <= 64 ? data.id : undefined;
      if (!id) return;
      if (data.type === "appos:embed-end") return end(id);
      const rect = readRect(data.rect);
      if (typeof data.app !== "string" || typeof data.path !== "string" || !rect) return;
      const had = shown.get(id);
      if (had && (had.app !== data.app || had.path !== data.path)) end(id);
      const now = shown.get(id);
      if (now) return void place(now.box, rect);
      if (shown.size >= MAX_EMBEDS) return;
      // The page's frame goes in here, hidden until it has loaded, the slot's light or dark around it.
      const box = document.createElement("div");
      box.className = "app-embed";
      Object.assign(box.style, { position: "absolute", pointerEvents: "auto", visibility: "hidden", colorScheme: "light dark" });
      place(box, rect);
      layer.append(box);
      const s: Shown = { box, app: data.app, path: data.path };
      shown.set(id, s);
      void start(id, s).catch((e: unknown) => failed(id, s, e instanceof Error ? e.message : String(e)));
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
