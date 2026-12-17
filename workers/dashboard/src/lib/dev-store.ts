// Home lists drafts without loading the bundle packer or the Developer workspace.
import { req } from "./db.ts";

/**
 * A dev app: source files kept in the dashboard's IndexedDB, bundled fresh
 * every time it runs. Files are text; plain HTML, CSS and ES modules run
 * with no build step.
 */
export interface DevApp {
  id: string;
  /** did:key the dev viewer signs live builds with. */
  signingKey: string;
  /** did:key the home screen copy is signed with. A second key, so the
   * preview and the installed app keep separate origins and data. */
  releaseKey?: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  files: Record<string, string>;
  /**
   * The files of a forked build that aren't text (a font, an image), by path: packed with `files` as they are, and not
   * edited here. Missing on a dev app made here.
   */
  assets?: Record<string, Uint8Array>;
  /** The installed app this dev app was last promoted to. */
  promotedAppId?: string;
}

export type DevAppSummary = Omit<DevApp, "files" | "assets"> & { fileCount: number; icon?: string };

/** Where an app's code panel is kept as it was left (useKept's key; DevWorkspace.tsx DevCode): forgotten with a dev app. */
export const codeKey = (id: string) => `appos:dev-code:${id}`;

/** A new dev app's id. Create app makes it first, so the letter it previews has the colour the app will have. */
export const newDevAppId = () => `dev-${crypto.randomUUID()}`;

/** The path of the icon Create app writes: the last place a bundle's icon is looked for (bundleMeta), so it needs no manifest. */
export const DEV_ICON = "/favicon.svg";

/**
 * A dev app's icon as a data: URL, or nothing for the letter: the SVG its manifest names (a forked build's own icon),
 * else the one Create app wrote, in the order a bundle's icon is looked for (bundleMeta).
 */
export function devIcon(files: Record<string, string>): string | undefined {
  const svg = manifestIcon(files) ?? files[DEV_ICON];
  return svg ? `data:image/svg+xml,${encodeURIComponent(svg)}` : undefined;
}

function manifestIcon(files: Record<string, string>): string | undefined {
  const manifest = files["/manifest.webmanifest"] ?? files["/manifest.json"];
  if (!manifest) return undefined;
  try {
    const icons: unknown = (JSON.parse(manifest) as { icons?: unknown } | null)?.icons;
    for (const icon of Array.isArray(icons) ? (icons as { src?: unknown }[]) : []) {
      const path = typeof icon?.src === "string" ? new URL(icon.src, "https://bundle.invalid/").pathname : "";
      if (path.endsWith(".svg") && files[path]) return files[path];
    }
  } catch {
    // Not a manifest that reads: the app has the icon it would without one.
  }
  return undefined;
}

/**
 * The installed app this dev app was promoted to, while it's still installed: once that app is deleted, the dev app
 * is a draft again. Read promotedAppId only through this.
 */
export function promotedApp(dev: Pick<DevApp, "promotedAppId">, installed: { has(id: string): boolean }): string | undefined {
  return dev.promotedAppId && installed.has(dev.promotedAppId) ? dev.promotedAppId : undefined;
}

const DB_NAME = "appos-dev";
const STORE = "apps";
let dbPromise: Promise<IDBDatabase> | undefined;
function db(): Promise<IDBDatabase> {
  if (!dbPromise) {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () =>
      open.result.createObjectStore(STORE, { keyPath: "id" });
    dbPromise = req(open);
  }
  return dbPromise;
}

export async function store(mode: IDBTransactionMode) {
  return (await db()).transaction(STORE, mode).objectStore(STORE);
}

// Change notifications reach this tab directly and other tabs over a
// BroadcastChannel, so Home and Developer follow writes from other tabs.
const events = new EventTarget();
const channel =
  typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel("appos-dev");
channel?.addEventListener("message", (e: MessageEvent) =>
  events.dispatchEvent(new CustomEvent("change", { detail: e.data })),
);

interface DevChange {
  id: string;
  /** The file that changed, if one did. */
  path?: string;
  kind: "created" | "file" | "removed" | "updated";
}

export function notify(change: DevChange) {
  events.dispatchEvent(new CustomEvent("change", { detail: change }));
  channel?.postMessage(change);
}

export function onDevAppsChanged(fn: (change: DevChange) => void): () => void {
  const listener = (e: Event) => fn((e as CustomEvent<DevChange>).detail);
  events.addEventListener("change", listener);
  return () => events.removeEventListener("change", listener);
}

function summarize({ files, assets: _, ...rest }: DevApp): DevAppSummary {
  const icon = devIcon(files);
  return { ...rest, fileCount: Object.keys(files).length, ...(icon && { icon }) };
}

/** Every dev app, promoted ones too: promotedApp tells a draft from one that is on the home screen. */
export async function listDevApps(): Promise<DevAppSummary[]> {
  const all = (await req((await store("readonly")).getAll())) as DevApp[];
  return all.map(summarize).sort((a, b) => a.createdAt - b.createdAt);
}
