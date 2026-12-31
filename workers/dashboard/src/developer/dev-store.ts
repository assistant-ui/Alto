// Home lists drafts without loading the bundle packer or the Developer workspace.
import { connection, done, req } from "../platform/storage/db.ts";
import { keyState } from "../apps/install/signing";
import { nameFor } from "../platform/storage/storage-move";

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
  /** The app that made it (alto.drafts, app-drafts.ts), by its DID then, and may change it. None: made in Alto itself. */
  madeBy?: string;
  /** The other apps the person let change it (the assistant's Let in, agents/assistant/assistant-panel.tsx), by their DIDs. */
  letIn?: string[];
  /** The installed app this dev app was last promoted to. */
  promotedAppId?: string;
  /** The DID of the app its source ZIP was saved from, as the ZIP says it (dev-apps.ts zipOf): which release key may go with it. */
  zipOf?: string;
  /** The last build signed when that ZIP was saved. */
  zipBuild?: number;
}

export type DevAppSummary = Omit<DevApp, "files" | "assets"> & { fileCount: number; icon?: string };

/**
 * What Delete asks of a draft. Only a draft gives an app a new build, with its release key, and Alto can't know who has a
 * copy of the app: so it is said of every draft that has a key no other draft has. A key that was saved, or is saved
 * first, can go on in another draft (release-key.ts).
 */
export async function deleteDraftText({ id, releaseKey }: Pick<DevApp, "id" | "releaseKey">): Promise<string> {
  const text = "This permanently deletes the draft and all its files.";
  if (!releaseKey || (await listDevApps()).some((d) => d.releaseKey === releaseKey && d.id !== id)) return text;
  const state = await keyState(releaseKey);
  if (state === "missing") return text;
  const saved = state === "savable" ? ", unless you have saved its release key as a file" : "";
  // With a page of the person's the app's page goes on, by their account (publish-dialog.tsx): only the copies sent as a file end here.
  const [{ pagesUp }, { publicationOf }] = await Promise.all([import("./publishing"), import("../apps/records/store")]);
  const { up, unsure } = await pagesUp([await publicationOf(releaseKey)]);
  if (up.length) return `${text} After this, you can't update copies of the app that you sent as a file${saved}. Its public page stays up, and your account can publish to it again from any browser.`;
  // Published from here, and nobody to ask whether its page is up.
  if (unsure.length) return `${text} After this, you can't update copies of the app that you sent as a file${saved}. If it has a public page, your account can still publish to that from any browser.`;
  return `${text} After this, you can't update the app any more for anyone who has it${saved}.`;
}

/** Where an app's code panel is kept as it was left (useKept's key; DevCode): forgotten with a dev app. */
export const codeKey = (id: string) => `alto:dev-code:${id}`;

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

const DB_NAME = "alto-dev";
const STORE = "apps";
const dev = connection(() => {
  const open = indexedDB.open(nameFor(DB_NAME), 1);
  open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: "id" });
  return open;
});

export async function store(mode: IDBTransactionMode) {
  return (await dev.transaction(STORE, mode)).objectStore(STORE);
}

// Change notifications reach this tab directly and other tabs over a
// BroadcastChannel, so Home and Developer follow writes from other tabs.
const events = new EventTarget();
const channel =
  typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel("alto-dev");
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

/** The app a dev app was promoted to moved to its new key `to` (device-moves.ts): the next promotion signs with that. */
export async function moveReleaseKey(from: string, to: string): Promise<void> {
  const s = await store("readwrite");
  // One transaction, so a file saved meanwhile (dev-apps.ts change) is never written over.
  for (const app of (await req(s.getAll())) as DevApp[]) if (app.releaseKey === from) s.put({ ...app, releaseKey: to });
  await done(s.transaction);
}
