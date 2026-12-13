// The desktop bridge: what the appOS Electron shell (apps/desktop) exposes to
// the dashboard page, and nothing else.
//
// Security model (see apps/desktop/README.md):
// - The bridge exists only in the shell's own top-level page. Electron's
//   preload checks the page's origin against the configured appOS origin
//   before exposing anything, and the main process checks every IPC call's
//   sender frame again (main frame, appOS origin) before it touches a pty.
// - Apps run in sandboxed iframes on their own origins. The preload never
//   runs in subframes, and cross-origin frames cannot read window.parent's
//   globals, so no app can reach the bridge, even by postMessage: the
//   dashboard never forwards app messages to it.
// - Terminals are built-in shell UI (src/terminal/TerminalPane.tsx), not an
//   app bundle, so no third-party code ever holds a pty.

interface TerminalOpen {
  /** Output so far, when reattaching to a running terminal (reload, layout switch). */
  replay: string;
  /** True when this call started a new shell. */
  created: boolean;
  /** The shell's name, e.g. "zsh". */
  shell: string;
  /** Already exited (reattach after the shell ended). */
  exited?: number | null;
}

/** A file or folder dropped on the canvas, as main reports it. */
interface DroppedPath {
  path: string;
  name: string;
  dir: boolean;
}

/** Working directories for terminals about to open (from a folder icon). */
const terminalCwds = new Map<string, string>();

export function setTerminalCwd(id: string, cwd: string) {
  terminalCwds.set(id, cwd);
}

export function terminalCwd(id: string): string | undefined {
  return terminalCwds.get(id);
}

/** A Browser view's page, as main reports it. */
export interface BrowserState {
  url: string;
  title: string;
  canGoBack: boolean;
  canGoForward: boolean;
  loading: boolean;
  /** The page's background colour (CSS), once read; missing in older builds. */
  background?: string | null;
}

/** Where a Browser pane is on the shell page (CSS px), and the canvas zoom. */
interface BrowserPlace {
  visible: boolean;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  zoom?: number;
  /** Give the page the keyboard. */
  focus?: boolean;
  /** A canvas window: the page's pinches zoom the canvas (onPinch). */
  pinch?: boolean;
  /** The pane's corner radius on screen (CSS px), to clip the view to. */
  radius?: number;
}

export interface DesktopBridge {
  version: 1;
  platform: string;
  terminal: {
    /**
     * Starts the terminal `id` (login shell, in `cwd` or the home directory),
     * or reattaches to it. `cwd` must be a folder dropped on the canvas
     * (main checks); older builds ignore it.
     */
    open(id: string, cols: number, rows: number, cwd?: string | null): Promise<TerminalOpen>;
    write(id: string, data: string): void;
    resize(id: string, cols: number, rows: number): void;
    /** Ends the shell (closing its window or tab). */
    close(id: string): void;
    onData(fn: (id: string, data: string) => void): () => void;
    onExit(fn: (id: string, code: number | null) => void): () => void;
  };
  /**
   * Files and folders dropped on the canvas (src/canvas/DesktopIcons.tsx).
   * Missing in older builds.
   */
  files?: {
    /** The dropped File's real path, registered with main; null if it has none. */
    dropped(file: File): Promise<DroppedPath | null>;
    /** The icon's native context menu at `at` (CSS px); what was picked. Main reveals in Finder itself. */
    menu(path: string, at?: { x: number; y: number }): Promise<"terminal" | "reveal" | "remove" | null>;
  };
  /**
   * The menu bar's View → Tabs / Canvas (src/canvas/layoutMode.ts). The
   * canvas layout exists only where this does. Missing in older builds.
   */
  view?: {
    /** Reports the current layout, for the menu's checkmark. */
    layout(mode: "tabs" | "canvas"): void;
    /** The menu picked a layout. */
    onLayout(fn: (mode: "tabs" | "canvas") => void): () => void;
  };
  /**
   * Browser views (src/browser): native web views main lays over the shell
   * page, in their own session, with no bridge. Missing in older builds.
   */
  /** Desktop builds from before shared frames have none. */
  shell?: {
    /** A JPEG data URL of part of the page (CSS pixels), or null. */
    capture(rect: { x: number; y: number; width: number; height: number }): Promise<string | null>;
  };
  browser?: {
    /** Creates the view `id` at `url`, or reattaches to it. */
    open(id: string, url?: string | null): Promise<BrowserState & { created: boolean }>;
    /** A URL, a host, or words to search for. */
    navigate(id: string, input: string): void;
    go(id: string, action: "back" | "forward" | "reload" | "stop"): void;
    place(id: string, place: BrowserPlace): void;
    /** An image data URL of the page, for when the live view is hidden. */
    snapshot(id: string): Promise<string | null>;
    close(id: string): void;
    onState(fn: (id: string, state: BrowserState) => void): () => void;
    /** A page opened a window: open it as a new Browser. */
    onNewWindow(fn: (url: string) => void): () => void;
    /** A pinch over a page placed with `pinch`, in the shell page's CSS px.
     * Missing in builds from before canvas pinch. */
    onPinch?(fn: (id: string, pinch: { clientX: number; clientY: number; deltaY: number; deltaMode: number }) => void): () => void;
  };
}

declare global {
  interface Window {
    apposDesktop?: DesktopBridge;
  }
}

/** The bridge, when running in the appOS desktop shell. */
export function desktop(): DesktopBridge | undefined {
  return typeof window === "undefined" ? undefined : window.apposDesktop;
}

const TERMINAL_PREFIX = "terminal-";

export const isTerminalId = (id: string) => id.startsWith(TERMINAL_PREFIX);

const BROWSER_PREFIX = "browser-";

export const isBrowserId = (id: string) => id.startsWith(BROWSER_PREFIX);

/** The App Store's one tab (src/store), in every build. */
export const STORE_ID = "store";

export const isStoreId = (id: string) => id === STORE_ID;

/** A file-based app's start page (src/start): the shell's tab for an app opened without a file, until a file is picked. */
export const START_PREFIX = "start-";

export const isStartId = (id: string) => id.startsWith(START_PREFIX);

/** The start page tab of the app with id `appId`. */
export const startId = (appId: string) => `${START_PREFIX}${appId}`;

/** The app a start page tab is of. */
export const startAppId = (id: string) => id.slice(START_PREFIX.length);

/** Built-in tabs (terminals, browsers, the App Store, start pages): shell UI, not live files. */
export const isBuiltinId = (id: string) => isTerminalId(id) || isBrowserId(id) || isStoreId(id) || isStartId(id);

const randomHex = () => [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, "0")).join("");

export function newTerminalId(): string {
  return `${TERMINAL_PREFIX}${randomHex()}`;
}

export function newBrowserId(): string {
  return `${BROWSER_PREFIX}${randomHex()}`;
}
