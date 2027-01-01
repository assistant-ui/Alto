// One app's page inside another's (alto.embed): the Board's composer in Blueprints, say; or a file in its own app inside
// another app (alto.embedFile): a calendar in a plan, live. The shell runs it, not the
// app that shows it: the page is a frame of its own app, booted and served as any of that app's frames are (its own
// origin, storage, files and grants), laid over the slot the showing app keeps for it. So the showing app never holds
// the other app's frame (it can't navigate it, read it or cover it; only Alto's own Library has pictures behind its page,
// which no press reaches), and the other app sees nothing of the showing
// app's but the selection it hands over (alto.setSelection), stamped with who it came from.
//
// The showing app's side (its frame, `host`), over postMessage:
//
//   alto:embed { id, app, path, rect }   show the page at `path` of the app with DID `app` over `rect` (CSS px of
//                                         the frame's viewport), or move it there; another app or path starts again
//   alto:embed { id, address, rect }     the same for the file at `address`, in the app that opens it (embedFile)
//   alto:embed { …, seen }               the part of rect that shows, where the slot's own page cuts it off (a slot that
//                                         scrolls): the rest of it is cut off here too, and can't be clicked
//   alto:embed-end { id }                take it away
//   alto:selection { selection }         what is selected in it now ({ label, address?, lines?, text? }, or null): every page
//                                         it shows gets it, with { did, name } of the app
//   shell -> app: alto:embed-size { id, height }, the shown page's height, which its slot takes (a page's, not a file's)
//   shell -> app: alto:picture { address, state }, how a small picture is doing (EmbedShell.pictures): "waiting", "shown", or
//                                         "none" where there is none. Only the shell's own app has those
//
// Every kind of embed keeps the embedded app's consent: the showing app lays another app's UI, with the person's
// access, wherever it likes in its frame, so only an app that says so is shown, or a click there could be the showing
// app's trick (clickjacking). A page is shown only where its app lists its path in alto.embeddable: the app decides
// which of its pages make sense inside another app's. A file is shown only where its app says its files may be
// (alto.embeddableFiles: true, checked once the shell knows the app), the shell finds it and the
// person may open it (EmbedShell.openFile); and it is read-only (EmbedOf.role), whatever their role, so nothing clicked
// in the slot changes it. A shell may open one to use for an app of its own, which it knows by its DID: Alto does for
// Browse (embedShell). The showing app names an address and gets nothing back, not the file's data, its app or
// whether it opened. So a file's slot keeps the size the showing app gives it (its height would say whether the file
// opened), and a file that won't open shows why in it ("Can't open this file"), never as an error in the showing app.
// One level: a shown page shows no other app's. The pages go with the showing app's document (a reload, a new page)
// and with its frame.
//
// Experimental, as @alto-os/shell/embeds: for a page that is a whole shell of its own, on the loader (loader.ts). Alto's own
// shell uses it too. Each passes in what differs (EmbedShell): how it finds an app, how it starts a page's frame, and where
// a page that didn't show is reported.
import { cleanText } from "../../protocol/src/shown-name.ts";

declare const __ALTO_APP_SCREENS__: boolean;
const slots = typeof __ALTO_APP_SCREENS__ === "undefined" || __ALTO_APP_SCREENS__;

/** A path in an app: one leading "/" (isPath). */
type Path = `/${string}`;
/** What is selected in an app, as it hands it over (alto.setSelection). */
type Selection = {
  /** What it is, in a few words of the app's: "3 shapes". One line. */
  label: string;
  /** Where it is, as the app's own path: never a whole address, which could be the file's, with its owner's handle and folders. */
  address?: Path;
  /** The first and last line of it there, counting from 1. */
  lines?: [number, number];
  /** The selected text, where there is any. */
  text?: string;
};
/** A selection as a shown page gets it: with the app it is in. */
type EmbeddedSelection = Selection & { app: { did: string; name: string } };

/** Experimental. A trusted install and the screens from its checked manifest. Keep id stable through updates.
 * install changes on reinstall. Older installs use their original addedAt instead. */
export type ScreenApp = {
  id: string;
  bundleId: string;
  name: string;
  hash?: string;
  icon?: string;
  screens?: readonly { type?: string; action?: string; path: string }[];
  embeddable?: string[];
  /** Nobody is asked to choose it: it keeps many files, or came here with one. It opens on a named file, or to show its answer. */
  onlyNamed?: boolean;
} & ({ install: string; addedAt?: number } | { install?: string; addedAt: number });

/** Experimental. What launch() needs to run a frame as a shown page: who shows it, the selection there, and its height going back. */
export type EmbedOf = {
  by: { did: string; name: string };
  selection: { get(): EmbeddedSelection | null; subscribe(fn: () => void): () => void };
  onSize(height: number): void;
  /** This file needs its first open in its own tab. */
  onNeedsStart?(why: string): void;
  /**
   * "viewer": a shown file, a view screen or a locked screen, which runs as a viewer at most, whatever the person's role: the shell
   * caps its calls (x-alto-role-cap), tells it so in its hello, and changes nothing for it. With `screen` it may call only
   * the methods its manifest lists for that screen, on its own file: no list of the app's other files, no token for another host.
   * Without a role the page runs with the person's full access inside another app: give its frame no permission beyond
   * what they gave that app, and no clipboard.
   */
  role?: "viewer";
  screen?: {
    hello(): unknown;
    /** The entry's own id, for its page's hello. */
    card?: string;
    /** Answered already: for its page's hello too. The frame gets no file and may call nothing, not even what the screen lists. */
    handled?: { shown?: unknown; answer: unknown };
    /** The LiveWorker the frame runs on, where the page around it named one: exactly that file, else call fail. Never another one. */
    file?: string;
    /** `pressed`, of an answer: whether the shell knows of a press in this frame that no earlier answer used. "unknown" where the browser can't tell. Never the frame's own word. */
    message(data: Record<string, unknown>, post: (msg: unknown) => void, pressed?: boolean | "unknown"): void;
    type: string;
    action: string;
    changed(): void;
    /** Ask before starting or resuming, and after every wait, with the fresh install too. Call changed() and stop if it no longer fits. */
    current(app?: ScreenApp): boolean;
  };
};

type Rect = { x: number; y: number; width: number; height: number };

/** How many pages one frame shows at once, besides its shell's pictures (EmbedShell.pictures). */
const MAX_EMBEDS = 4;
/** The most of a selection's text that goes, the longest label, and the longest address. */
const MAX_SELECTION = 16_000;
const MAX_LABEL = 80;
const MAX_ADDRESS = 2048;
/** What a file's box says when it won't open, and the room it takes. */
const REFUSED = "Can't open this file";
/** A coordinate or size past this is no layout. */
const MAX_PX = 100_000;

/**
 * A selection as an app sent it, checked; null for nothing selected. An app can send what it likes, so an address that
 * isn't a path in it is left out here, and the rest stays. An app built with an SDK from before labels sends text alone:
 * its label is the lines it is on, or that it is text.
 */
function readSelection(v: unknown): Selection | null {
  if (!v || typeof v !== "object") return null;
  const s = v as Record<string, unknown>;
  const said = readAddress(s.address);
  const address = said !== undefined && isPath(said) ? said : undefined;
  const text = typeof s.text === "string" && s.text.trim() ? s.text.slice(0, MAX_SELECTION) : undefined;
  const l = s.lines;
  const lines =
    Array.isArray(l) && l.length === 2 && l.every((n) => Number.isSafeInteger(n) && (n as number) >= 1) && (l[0] as number) <= (l[1] as number)
      ? ([l[0], l[1]] as [number, number])
      : undefined;
  const label = (typeof s.label === "string" && cleanText(s.label.slice(0, 1000), MAX_LABEL)) || (text && (lines ? (lines[0] === lines[1] ? `Line ${lines[0]}` : `Lines ${lines[0]} to ${lines[1]}`) : "Text"));
  if (!label) return null;
  return { label, ...(address && { address }), ...(lines && { lines }), ...(text && { text }) };
}

/** Whether `address` is a path in an app: not a whole URL, nor "//host", which a browser reads as one. */
const isPath = (address: string): address is Path => /^\/(?![/\\])/.test(address);

/** A slot's box as an app sent it, checked. */
function readRect(v: unknown): Rect | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  const at = (n: unknown) => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= MAX_PX;
  if (!at(r.x) || !at(r.y) || !at(r.width) || !at(r.height) || (r.width as number) < 0 || (r.height as number) < 0) return null;
  return { x: r.x as number, y: r.y as number, width: r.width as number, height: r.height as number };
}

/**
 * `path` (with a query, maybe) as the URL reads it, when its page is one the app lists in alto.embeddable; else
 * undefined. What is checked is what is shown: the frame gets this, never `path` as the app spelled it.
 */
function embeddable(app: { embeddable?: string[] }, path: string): string | undefined {
  if (!isPath(path) || path.length > 2048) return undefined;
  let url: URL;
  try {
    url = new URL(path, "https://app.invalid");
  } catch {
    return undefined;
  }
  return url.origin === "https://app.invalid" && app.embeddable?.includes(url.pathname) ? url.pathname + url.search : undefined;
}

/** A file's address as an app sent it: a URL or a path, one line, not too long; else undefined. */
function readAddress(v: unknown): string | undefined {
  return typeof v === "string" && v && v.length <= MAX_ADDRESS && !/[\u0000-\u001f\u007f]/.test(v) ? v : undefined;
}

type FileTab = { open(): void; title(): Promise<string | undefined>; whenStarted?(signal: AbortSignal): Promise<void> };

/** Experimental. What a shell gives unstable_serveEmbeds. */
export type EmbedShell<App extends { embeddable?: string[] }> = {
  /** The app with this DID, with the alto.embeddable of its verified manifest; null when this shell has none to show. */
  find(did: string): Promise<App | null>;
  /**
   * Starts the frame of `app`'s page at `path` in `box`, as a page `embed` shows. `loaded(on)` shows or hides the box;
   * `fail(why)` takes it away. Answers how to stop it. Serve no embeds for this frame: a shown page shows no other app's.
   * What it may do is in EmbedOf (`role`, `screen`), and holding it to that is the shell's part.
   */
  mount(box: HTMLDivElement, app: App, path: string, embed: EmbedOf, on: { loaded(on: boolean): void; fail(why: string): void }): Promise<() => void> | (() => void);
  /**
   * Opens the file at `address` in `box`, as a page `embedFile` shows: the shell finds the file and the app that opens
   * it, for the person here, and starts that app's frame on it only when that app lets its files be shown
   * (alto.embeddableFiles) and they may open it, read-only (`embed.role`) whatever their access to it.
   * `refuse(why)` when it won't (nothing there, not shared with them, signed out, an app that doesn't allow it): the
   * box says so, in words for the person. `needsStart(why, tab)` includes a button to open the file in its app.
   * `loaded(true, tab)` gives a shown file the same button on focus.
   * `none()` when a picture can't be drawn: its slot stays as it is. Answers how to stop it. A shell without it shows no files: each one is
   * refused.
   */
  openFile?(
    box: HTMLDivElement,
    address: string,
    embed: EmbedOf,
    on: { loaded(on: boolean, tab?: FileTab): void; fail(why: string): void; refuse(why: string): void; needsStart(why: string, tab: FileTab): void; none(): void },
  ): Promise<() => void> | (() => void);
  /** An app screen whose content comes by a separate message. A shell without this ignores both. Give it only to showing
   * apps you trust, by their exact DID: they decide where a screen lies, and they get its answers. */
  slot?(box: HTMLDivElement, by: EmbedOf["by"], post: (msg: Record<string, unknown>) => void): {
    receive(message: Record<string, unknown>): void;
    placed(seen: Rect | null, y: number): void;
    stop(): void;
  };
  /** The files (`is`, by their address) that are small pictures: at most `most` at once, counted apart, so they never take a page's place. */
  pictures?: { is(address: string): boolean; /** Those behind the app's page, not over it: seen where the page is clear, so what the page has there is over them. */ under(address: string): boolean; most: number };
  /** A page that didn't show, in a line. */
  report(text: string): void;
};

/** What the boxes need of a stylesheet, kept here: a shell has neither Tailwind nor Alto's own styles for them. */
function styleEmbeds() {
  if (document.head.querySelector("style[data-alto-embeds]")) return;
  const style = document.createElement("style");
  style.dataset.altoEmbeds = "";
  style.textContent = `
.app-embed iframe { display: block; width: 100%; height: 100%; border: none; background: transparent }
:is(.app-host, .app-pane):not(.active) .app-embed { visibility: hidden !important }
.app-embed > .app-embed-open { position: absolute; top: 8px; left: 8px; z-index: 10; max-width: calc(100% - 16px); pointer-events: none; opacity: 0 }
.app-embed > .app-embed-open:focus { pointer-events: auto; opacity: 1 }`;
  document.head.append(style);
}

/**
 * Experimental. The pages frame `host` (of app `by`) shows: its alto:embed, alto:embed-end and alto:selection go to `handle`;
 * `reset` when its document goes; `dispose` with the frame. `post` sends to the frame.
 */
export function unstable_serveEmbeds<App extends { embeddable?: string[] }>(host: HTMLIFrameElement, by: { did: string; name: string }, post: (msg: Record<string, unknown>) => void, shell: EmbedShell<App>) {
  styleEmbeds();
  // Over the frame, its size and place: the pages are clipped to it.
  const layer = document.createElement("div");
  layer.className = "app-embeds";
  Object.assign(layer.style, { position: "absolute", overflow: "hidden", pointerEvents: "none" });
  host.after(layer);
  /** Its like behind the frame, for the pictures that go there (EmbedShell.pictures `under`): where the page is clear, it is the page's ground. */
  const behind = shell.pictures && (layer.cloneNode() as HTMLDivElement);
  if (behind) {
    behind.style.background = "var(--kit-surface)";
    host.style.position = "relative";
    host.before(behind);
  }
  const fit = () => {
    for (const at of [layer, behind]) if (at) Object.assign(at.style, { left: `${host.offsetLeft}px`, top: `${host.offsetTop}px`, width: `${host.offsetWidth}px`, height: `${host.offsetHeight}px` });
  };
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

  /** A page (`app`, `path`) or a file (`address`). */
  type Shown = { box: HTMLDivElement; app: string; path: string; address?: string; slot?: ReturnType<NonNullable<typeof shell.slot>>; stop?: () => void };
  const shown = new Map<string, Shown>();
  // Moved, not laid out anew: it follows a page that scrolls, and the browser would count each step as this page jumping.
  // To whole pixels of the screen, as layout does: text between two is blurred.
  const place = (box: HTMLDivElement, r: Rect, seen: Rect | null) => {
    const [x, y] = [r.x, r.y].map((at) => Math.round(at * devicePixelRatio) / devicePixelRatio) as [number, number];
    Object.assign(box.style, {
      transform: `translate(${x}px, ${y}px)`,
      width: `${r.width}px`,
      height: `${r.height}px`,
      clipPath: seen ? `inset(${seen.y - y}px ${x + r.width - seen.x - seen.width}px ${y + r.height - seen.y - seen.height}px ${seen.x - x}px)` : "",
    });
  };
  const end = (id: string) => {
    const s = shown.get(id);
    if (!s) return;
    shown.delete(id);
    s.stop?.();
    s.box.remove();
  };
  const openButton = (tab: FileTab, inCard: boolean) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "pill is-words";
    if (inCard) {
      Object.assign(button.style, {
        flex: "none", alignSelf: "flex-start", maxWidth: "100%", height: "28px", marginTop: "4px", padding: "0 12px",
        border: "1px solid currentColor", borderRadius: "99px", background: "Canvas", color: "CanvasText", font: "inherit",
        whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", cursor: "pointer",
      });
    } else {
      button.className += " app-embed-open";
      // Keep the button focused through the click in Safari.
      button.onmousedown = (event) => event.preventDefault();
    }
    button.onclick = (event) => {
      if (event.isTrusted) tab.open();
    };
    const label = document.createElement("span");
    label.textContent = "Open this file";
    button.append(label);
    void tab.title().then((title) => {
      const name = title && cleanText(title, MAX_LABEL);
      if (name) label.textContent = `Open ${name}`;
    }, () => {});
    return button;
  };
  // A file that won't open: its box says so, and the showing app hears nothing of it.
  const refused = (id: string, s: Shown, why: string, tab?: FileTab) => {
    if (shown.get(id) !== s) return;
    s.stop?.();
    s.stop = undefined;
    const card = document.createElement("div");
    card.className = "app-embed-refused";
    card.setAttribute("role", "status");
    Object.assign(card.style, {
      boxSizing: "border-box",
      height: "100%",
      overflow: "hidden",
      display: "flex",
      flexDirection: "column",
      justifyContent: "center",
      padding: tab ? "2px 12px" : "12px 16px",
      border: "1px dashed color-mix(in srgb, currentColor 30%, transparent)",
      borderRadius: "8px",
      background: "Canvas",
      color: "CanvasText",
      font: "14px/1.4 system-ui, sans-serif",
    });
    const title = document.createElement("strong");
    title.textContent = REFUSED;
    const words = document.createElement("div");
    words.textContent = why;
    Object.assign(words.style, { opacity: "0.7", marginTop: "2px" });
    const text = document.createElement("div");
    text.style.overflow = "hidden";
    text.append(title, words);
    card.append(text);
    if (tab) card.append(openButton(tab, true));
    s.box.replaceChildren(card);
    s.box.style.visibility = "visible";
  };
  const failed = (id: string, s: Shown, why: string) => {
    if (s.address !== undefined) {
      // No address in the log: it names the file.
      shell.report(`A file didn't show in ${by.name}: ${why}`);
      return refused(id, s, why);
    }
    shell.report(`The page ${s.path} of ${s.app} didn't show in ${by.name}: ${why}`);
    if (shown.get(id) === s) end(id);
  };

  const show = (id: string, s: Shown, canRetry = true) => {
    shown.set(id, s);
    void start(id, s, canRetry).catch((e: unknown) => failed(id, s, e instanceof Error ? e.message : String(e)));
  };
  const start = async (id: string, s: Shown, canRetry: boolean) => {
    const fail = (why: string) => failed(id, s, why);
    // A file's slot keeps its size (above).
    const onSize = (height: number) => void (shown.get(id) === s && s.address === undefined && post({ type: "alto:embed-size", id, height }));
    const pictured = (state: "waiting" | "shown" | "none") => {
      if (shown.get(id) === s && s.address !== undefined && shell.pictures?.is(s.address)) post({ type: "alto:picture", address: s.address, state });
    };
    const shows = (on: boolean) => {
      if (shown.get(id) !== s) return;
      s.box.style.visibility = on ? "visible" : "hidden";
      s.box.classList.toggle("loaded", on);
    };
    const loaded = (on: boolean, tab?: FileTab) => {
      shows(on);
      pictured(on ? "shown" : "waiting");
      if (!on || !tab || shown.get(id) !== s || s.box.querySelector("button, .app-embed-refused")) return;
      s.box.append(openButton(tab, false));
    };
    const none = () => (shows(false), pictured("none"));
    if (s.address !== undefined) {
      if (!shell.openFile) return refused(id, s, "Files don't open inside apps here.");
      const needsStart = (why: string, tab: FileTab) => {
        if (shown.get(id) !== s) return;
        refused(id, s, why, tab);
        // Try this slot once more when the app starts in its own tab.
        if (!canRetry || !tab.whenStarted) return;
        const wait = new AbortController();
        s.stop = () => wait.abort();
        void tab.whenStarted(wait.signal).then(() => {
          if (wait.signal.aborted) return;
          wait.abort();
          shows(false);
          s.box.replaceChildren();
          show(id, { ...s, stop: undefined }, false);
        }, () => wait.abort());
      };
      const stop = await shell.openFile(s.box, s.address, { by, selection: selected, onSize, role: "viewer" }, { loaded, fail, refuse: (why) => refused(id, s, why), needsStart, none });
      if (shown.get(id) !== s || s.stop) return stop();
      s.stop = stop;
      return;
    }
    const app = await shell.find(s.app);
    if (shown.get(id) !== s) return;
    if (!app) return fail("that app isn't here.");
    const path = embeddable(app, s.path);
    if (!path) return fail("that app doesn't list the page in alto.embeddable.");
    const stop = await shell.mount(s.box, app, path, { by, selection: selected, onSize }, { loaded, fail });
    if (shown.get(id) !== s) return stop();
    s.stop = stop;
  };

  return {
    /** What is selected in the frame now, and as it changes. */
    selected,
    handle(data: Record<string, unknown>) {
      if (data.type === "alto:selection") {
        const s = readSelection(data.selection);
        selection = s && { ...s, app: by };
        for (const fn of [...heard]) fn();
        return;
      }
      const id = typeof data.id === "string" && data.id.length <= 64 ? data.id : undefined;
      if (!id) return;
      if (data.type === "alto:embed-end") return end(id);
      if (slots && data.type !== "alto:embed") return shown.get(id)?.slot?.receive(data);
      const rect = readRect(data.rect);
      const seen = readRect(data.seen);
      const address = data.address === undefined ? undefined : readAddress(data.address);
      const slot = slots && !!shell.slot && data.app === undefined && data.path === undefined && address === undefined;
      const app = address === undefined && !slot ? data.app : "";
      const path = address === undefined && !slot ? data.path : "";
      if ((data.address !== undefined && address === undefined) || typeof app !== "string" || typeof path !== "string" || !rect) return;
      const had = shown.get(id);
      if (had && ((slots && !!had.slot !== slot) || had.app !== app || had.path !== path || had.address !== address)) end(id);
      const now = shown.get(id);
      if (now) {
        place(now.box, rect, seen);
        if (slots) now.slot?.placed(seen, rect.y);
        return;
      }
      const picture = (at: string | undefined) => at !== undefined && !!shell.pictures?.is(at);
      const few = picture(address);
      if ([...shown.values()].filter((s) => picture(s.address) === few).length >= (few ? shell.pictures!.most : MAX_EMBEDS)) return;
      // The page's frame goes in here, hidden until it has loaded, the slot's light or dark around it.
      const box = document.createElement("div");
      box.className = "app-embed";
      Object.assign(box.style, { position: "absolute", left: "0", top: "0", pointerEvents: "auto", visibility: "hidden", colorScheme: "light dark" });
      place(box, rect, seen);
      (behind && address !== undefined && shell.pictures!.under(address) ? behind : layer).append(box);
      const s: Shown = { box, app, path, ...(address !== undefined && { address }) };
      if (slot) {
        shown.set(id, s);
        s.slot = shell.slot!(box, by, (msg) => {
          if (shown.get(id) === s) post({ ...msg, id });
        });
        s.slot.placed(seen, rect.y);
        s.stop = s.slot.stop;
        return;
      }
      show(id, s);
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
      behind?.remove();
    },
  };
}
