import { resetDb } from "./db";
import { normalizePath, packFiles } from "./pack";
import { createSigningKey, signWithKey } from "./signing";
import { labelForId } from "./swbn/identity";
import { manifestPath } from "./swbn/manifest";

/**
 * A dev app: source files kept in the dashboard's IndexedDB, bundled fresh
 * every time it runs. Files are text; plain HTML, CSS and ES modules run
 * with no build step.
 */
export interface DevApp {
  id: string;
  /** The dev viewer's origin label, from `signingKey`. */
  key: string;
  /** did:key the dev viewer signs live builds with. */
  signingKey?: string;
  /** did:key the home screen copy is signed with. A second key, so the
   * preview and the installed app keep separate origins and data. */
  releaseKey?: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  files: Record<string, string>;
  /** The installed app this dev app was last promoted to. */
  promotedAppId?: string;
}

export type DevAppSummary = Omit<DevApp, "files"> & { fileCount: number };

export type Template = "html" | "react" | "empty";

const DB_NAME = "appos-dev";
const STORE = "apps";
/** Generous, but keeps one runaway write from filling the quota. */
const MAX_FILE_CHARS = 5 * 1024 * 1024;

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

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

/** Test hook: forget the open connection (after swapping `indexedDB`). */
export function resetDevDb() {
  dbPromise = undefined;
  resetDb();
}

async function store(mode: IDBTransactionMode) {
  return (await db()).transaction(STORE, mode).objectStore(STORE);
}

// Change notifications reach this tab directly and other tabs over a
// BroadcastChannel, so a Dev page in one tab follows writes from another.
const events = new EventTarget();
const channel =
  typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel("appos-dev");
channel?.addEventListener("message", (e: MessageEvent) =>
  events.dispatchEvent(new CustomEvent("change", { detail: e.data })),
);

export interface DevChange {
  id: string;
  /** The file that changed, if one did. */
  path?: string;
  kind: "created" | "file" | "deleted" | "removed" | "updated";
}

function notify(change: DevChange) {
  events.dispatchEvent(new CustomEvent("change", { detail: change }));
  channel?.postMessage(change);
}

export function onDevAppsChanged(fn: (change: DevChange) => void): () => void {
  const listener = (e: Event) => fn((e as CustomEvent<DevChange>).detail);
  events.addEventListener("change", listener);
  return () => events.removeEventListener("change", listener);
}

function summarize({ files, ...rest }: DevApp): DevAppSummary {
  return { ...rest, fileCount: Object.keys(files).length };
}

export function templateFiles(name: string, template: Template): Record<string, string> {
  const title = name.replace(/[<>&"]/g, "");
  if (template === "empty") return {};
  if (template === "react") {
    return {
      "/index.html": `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
    <meta name="color-scheme" content="light dark" />
    <link rel="stylesheet" href="/style.css" />
    <script type="importmap">
      {
        "imports": {
          "react": "https://esm.sh/react@19.3.1",
          "react/": "https://esm.sh/react@19.3.1/",
          "react-dom/client": "https://esm.sh/react-dom@19.3.1/client?deps=react@19.3.1"
        }
      }
    </script>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/main.js"></script>
  </body>
</html>
`,
      "/main.js": `import { createElement as h, useState } from "react";
import { createRoot } from "react-dom/client";

function App() {
  const [count, setCount] = useState(0);
  return h("main", null,
    h("h1", null, ${JSON.stringify(title)}),
    h("button", { onClick: () => setCount(count + 1) }, \`Clicked \${count} times\`),
  );
}

createRoot(document.getElementById("root")).render(h(App));
`,
      "/style.css": STARTER_CSS,
    };
  }
  return {
    "/index.html": `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
    <meta name="color-scheme" content="light dark" />
    <link rel="stylesheet" href="/style.css" />
  </head>
  <body>
    <main>
      <h1>${title}</h1>
      <p id="out"></p>
    </main>
    <script type="module" src="/main.js"></script>
  </body>
</html>
`,
    "/main.js": `const out = document.getElementById("out");
out.textContent = "Edit main.js and this page reloads.";
console.log("${title.replace(/["\\]/g, "")} started");
`,
    "/style.css": STARTER_CSS,
  };
}

const STARTER_CSS = `:root {
  color-scheme: light dark;
  font-family: ui-sans-serif, system-ui, sans-serif;
}
body {
  margin: 0;
  padding: 24px;
}
`;

export async function createDevApp(
  name: string,
  template: Template = "html",
): Promise<DevApp> {
  const clean = name.trim();
  if (!clean) throw new Error("A dev app needs a name");
  const now = Date.now();
  const signingKey = await createSigningKey();
  const app: DevApp = {
    id: `dev-${crypto.randomUUID()}`,
    key: await labelForId(signingKey),
    signingKey,
    name: clean,
    createdAt: now,
    updatedAt: now,
    files: templateFiles(clean, template),
  };
  await req((await store("readwrite")).put(app));
  notify({ id: app.id, kind: "created" });
  return app;
}

export async function listDevApps(): Promise<DevAppSummary[]> {
  const all = (await req((await store("readonly")).getAll())) as DevApp[];
  return all.map(summarize).sort((a, b) => a.createdAt - b.createdAt);
}

export async function getDevApp(id: string): Promise<DevApp | undefined> {
  return req((await store("readonly")).get(id));
}

async function mustGet(id: string): Promise<DevApp> {
  const app = await getDevApp(id);
  if (!app) throw new Error(`No dev app with id ${id}`);
  return app;
}

async function put(app: DevApp) {
  await req((await store("readwrite")).put(app));
}

export async function writeFile(id: string, path: string, content: string) {
  if (typeof content !== "string") throw new Error("content must be a string");
  if (content.length > MAX_FILE_CHARS) throw new Error("File too large (5 MB max)");
  const p = normalizePath(path);
  const app = await mustGet(id);
  const created = !(p in app.files);
  app.files = { ...app.files, [p]: content };
  app.updatedAt = Date.now();
  await put(app);
  notify({ id, path: p, kind: "file" });
  return { path: p, size: content.length, created };
}

export async function readFile(id: string, path: string): Promise<string> {
  const p = normalizePath(path);
  const app = await mustGet(id);
  if (!(p in app.files)) throw new Error(`No file ${p} in ${app.name}`);
  return app.files[p];
}

export async function listFiles(id: string) {
  const app = await mustGet(id);
  return Object.entries(app.files)
    .map(([path, content]) => ({ path, size: content.length }))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
}

export async function deleteFile(id: string, path: string) {
  const p = normalizePath(path);
  const app = await mustGet(id);
  if (!(p in app.files)) throw new Error(`No file ${p} in ${app.name}`);
  const { [p]: _, ...rest } = app.files;
  app.files = rest;
  app.updatedAt = Date.now();
  await put(app);
  notify({ id, path: p, kind: "file" });
}

export async function updateDevApp(
  id: string,
  patch: Partial<Pick<DevApp, "name" | "promotedAppId">>,
) {
  const app = await mustGet(id);
  await put({ ...app, ...patch });
  notify({ id, kind: "updated" });
}

export async function removeDevApp(id: string) {
  await req((await store("readwrite")).delete(id));
  notify({ id, kind: "removed" });
}

/** Packs a dev app's files into an unsigned .wbn. */
export function packDevApp(app: DevApp): Uint8Array {
  return packFiles(Object.entries(withManifest(app)).map(([path, body]) => ({ path, body })));
}

/**
 * The dev app's files, its index.html linking a web app manifest, which appOS requires and finds only by the page's
 * link: its /manifest.webmanifest or /manifest.json, else one named for the app. A page that links one is left as is.
 */
function withManifest(app: DevApp): Record<string, string> {
  const html = app.files["/index.html"];
  if (html === undefined || manifestPath(html, "/")) return app.files;
  const files = { ...app.files };
  const own = ["/manifest.webmanifest", "/manifest.json"].find((p) => p in files);
  if (!own) files["/manifest.webmanifest"] = `${JSON.stringify({ name: app.name, start_url: "/" }, null, 2)}\n`;
  const link = `<link rel="manifest" href="${own ?? "/manifest.webmanifest"}">`;
  const head = /<head[^>]*>/i.exec(html);
  files["/index.html"] = head ? html.replace(head[0], head[0] + link) : link + html;
  return files;
}

/**
 * The dev app's preview or release key. Dev apps from before signing get
 * them now (the preview moves to its did:key origin).
 */
async function ensureKey(app: DevApp, which: "signingKey" | "releaseKey"): Promise<string> {
  const existing = app[which];
  if (existing) return existing;
  const did = await createSigningKey();
  const current = await mustGet(app.id);
  const patch: Partial<DevApp> =
    which === "signingKey" ? { signingKey: did, key: await labelForId(did) } : { releaseKey: did };
  await put({ ...current, ...patch });
  Object.assign(app, patch);
  return did;
}

/** Bundles and signs a dev app for the dev viewer. */
export async function bundleDevApp(app: DevApp): Promise<{ bundle: Uint8Array; did: string; key: string }> {
  const did = await ensureKey(app, "signingKey");
  return { bundle: await signWithKey(packDevApp(app), did), did, key: await labelForId(did) };
}

/** Bundles and signs a dev app for the home screen, with its release key. */
export async function promotionBundle(app: DevApp): Promise<Uint8Array> {
  return signWithKey(packDevApp(app), await ensureKey(app, "releaseKey"));
}
