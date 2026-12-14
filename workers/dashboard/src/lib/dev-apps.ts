import { committed, done, req } from "./db";
import { normalizePath, packFiles } from "./pack";
import { reactSource } from "./react-runtime";
import { createSigningKey, deleteKey, signBuild } from "./signing";
import { labelForId } from "./swbn/identity";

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
  /** The installed app this dev app was last promoted to. */
  promotedAppId?: string;
}

export type DevAppSummary = Omit<DevApp, "files"> & { fileCount: number };

export type Template = "html" | "react" | "empty";

const DB_NAME = "appos-dev";
const STORE = "apps";
/** Generous, but keeps one runaway write from filling the quota. */
const MAX_FILE_CHARS = 5 * 1024 * 1024;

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

interface DevChange {
  id: string;
  /** The file that changed, if one did. */
  path?: string;
  kind: "created" | "file" | "removed" | "updated";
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

async function templateFiles(name: string, template: Template): Promise<Record<string, string>> {
  const title = name.replace(/[<>&"]/g, "");
  if (template === "empty") return {};
  if (template === "react") {
    // The signed project stays self-contained, even after the dashboard upgrades React.
    const react = { ...(await import("virtual:react-template")).default };
    react["runtime.js"] ??= await reactSource();
    return {
      ...Object.fromEntries(Object.entries(react).map(([file, code]) => [`/react/${file}`, code])),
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
          "react": "/react/react.js",
          "react-dom/client": "/react/react-dom-client.js"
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
    signingKey,
    name: clean,
    createdAt: now,
    updatedAt: now,
    files: await templateFiles(clean, template),
  };
  await committed((await store("readwrite")).put(app));
  notify({ id: app.id, kind: "created" });
  return app;
}

export async function listDevApps(): Promise<DevAppSummary[]> {
  const all = (await req((await store("readonly")).getAll())) as DevApp[];
  return all.map(summarize).sort((a, b) => a.createdAt - b.createdAt);
}

export async function getDevApp(id: string): Promise<DevApp | undefined> {
  const app = (await req((await store("readonly")).get(id))) as DevApp | undefined;
  if (!app) return undefined;
  const next = rekeyed(app);
  if (next !== app) await change(id, () => {});
  return next;
}

/**
 * Files saved before paths were URL-encoded (normalizePath, Dec 13) are keyed by their raw name ("/a b.html"): they
 * move to the key a read or delete now looks for, written back once. A file saved since under the new key wins.
 */
function rekeyed(app: DevApp): DevApp {
  const files: Record<string, string> = {};
  let moved = false;
  for (const [path, content] of Object.entries(app.files)) {
    let p = path;
    try {
      p = normalizePath(path);
    } catch {
      // Not a path packFiles takes: kept as it was.
    }
    if (p !== path) moved = true;
    if (p === path || !(p in app.files)) files[p] = content;
  }
  return moved ? { ...app, files } : app;
}

/**
 * Reads the dev app and writes back what `edit` made of it, in one transaction: two writes at once (an agent's tools,
 * another tab) each start from the other's result instead of the older record. Resolves once the write commits.
 */
async function change<T>(id: string, edit: (app: DevApp) => T): Promise<T> {
  const tx = (await db()).transaction(STORE, "readwrite");
  const s = tx.objectStore(STORE);
  const committed = done(tx);
  let result: T;
  let failure: unknown;
  const get = s.get(id);
  get.onsuccess = () => {
    try {
      const found = get.result as DevApp | undefined;
      if (!found) throw new Error(`No dev app with id ${id}`);
      const app = rekeyed(found);
      result = edit(app);
      s.put(app);
    } catch (e) {
      failure = e;
      tx.abort();
    }
  };
  try {
    await committed;
  } catch (e) {
    throw failure ?? e;
  }
  return result!;
}

async function mustGet(id: string): Promise<DevApp> {
  const app = await getDevApp(id);
  if (!app) throw new Error(`No dev app with id ${id}`);
  return app;
}

function checkContent(content: string) {
  if (typeof content !== "string") throw new Error("content must be a string");
  if (content.length > MAX_FILE_CHARS) throw new Error("File too large (5 MB max)");
}

export async function writeFile(id: string, path: string, content: string) {
  checkContent(content);
  const p = normalizePath(path);
  const created = await change(id, (app) => {
    const created = !(p in app.files);
    app.files = { ...app.files, [p]: content };
    app.updatedAt = Date.now();
    return created;
  });
  notify({ id, path: p, kind: "file" });
  return { path: p, size: content.length, created };
}

/** Makes an empty file, leaving one already at that path as it is. The dev app as it is now, to show. */
export async function createFile(id: string, path: string): Promise<{ path: string; app: DevApp }> {
  const p = normalizePath(path);
  let created = false;
  const app = await change(id, (app) => {
    if (p in app.files) return app;
    created = true;
    app.files = { ...app.files, [p]: "" };
    app.updatedAt = Date.now();
    return app;
  });
  if (created) notify({ id, path: p, kind: "file" });
  return { path: p, app };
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
  await change(id, (app) => {
    if (!(p in app.files)) throw new Error(`No file ${p} in ${app.name}`);
    const { [p]: _, ...rest } = app.files;
    app.files = rest;
    app.updatedAt = Date.now();
  });
  notify({ id, path: p, kind: "file" });
}

export async function updateDevApp(
  id: string,
  patch: Partial<Pick<DevApp, "name" | "promotedAppId">>,
) {
  await change(id, (app) => void Object.assign(app, patch));
  notify({ id, kind: "updated" });
}

/**
 * Removes the dev app and its preview key. Its release key stays while the app it was promoted to is installed, which
 * still signs as it (removeApp deletes it with that app).
 */
export async function removeDevApp(id: string) {
  const app = await getDevApp(id);
  await committed((await store("readwrite")).delete(id));
  if (app) {
    await deleteKey(app.signingKey);
    const release = app.releaseKey;
    if (release && !(await (await import("./apps")).listApps()).some((a) => a.bundleId === release)) await deleteKey(release);
  }
  notify({ id, kind: "removed" });
}

/** Packs a dev app's files into an unsigned .wbn. */
function packDevApp(app: DevApp): Uint8Array {
  return packFiles(Object.entries(app.files).map(([path, body]) => ({ path, body })));
}

/** The dev app's release key, made on its first promotion. */
async function releaseKey(app: DevApp): Promise<string> {
  if (app.releaseKey) return app.releaseKey;
  const did = await createSigningKey();
  // A promotion in another tab may have made one first: that one stays.
  const kept = await change(app.id, (a) => (a.releaseKey ??= did));
  if (kept !== did) await deleteKey(did);
  app.releaseKey = kept;
  return kept;
}

/**
 * Bundles and signs a dev app for the dev viewer. Each run is the next build of the preview key (signBuild): its copy
 * refuses a second bundle under a build it ran, so saves can't share the manifest's.
 */
export async function bundleDevApp(app: DevApp): Promise<{ bundle: Uint8Array; did: string; key: string }> {
  const did = app.signingKey;
  return { bundle: await signBuild(packDevApp(app), did), did, key: await labelForId(did) };
}

/** Bundles and signs a dev app for the home screen, with its release key: the next build of that key. */
export async function promotionBundle(app: DevApp): Promise<Uint8Array> {
  return signBuild(packDevApp(app), await releaseKey(app));
}
