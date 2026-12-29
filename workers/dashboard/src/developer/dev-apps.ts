import { committed, done, req } from "../lib/db";
import { forkedManifest, forkWbn, type ForkedFrom } from "../apps/fork/fork-bundle";
import { normalizePath, packedFiles, packFiles } from "../../../../packages/app-bundle/src/pack";
import { reactSource } from "../lib/react-runtime";
import { createSigningKey, deleteKey, signBuild } from "../lib/signing";
import { labelForId } from "../../../../packages/app-bundle/src/swbn/identity";
import { innerBundle } from "../../../../packages/app-bundle/src/swbn/integrity";
import { readWbn } from "../../../../packages/app-bundle/src/swbn/wbn";
import { codeKey, DEV_ICON, newDevAppId, notify, store, type DevApp } from "./dev-store";
import { endGrants } from "../runtime/permissions/permissions";
import { forgetKept } from "../platform/storage/use-kept";
import { platformFields } from "../../../../packages/app-bundle/src/swbn/platform-key.ts";

/** The most a .zip may unpack to: an app file's limit (swbn/updates.ts BUNDLE_MAX_BYTES). */
const ZIP_MAX_BYTES = 32 * 1024 * 1024;
import { starterFiles } from "../lib/starter";

export type Template = "html" | "react" | "empty";

/** Generous, but keeps one runaway write from filling the quota. */
export const MAX_FILE_CHARS = 5 * 1024 * 1024;

async function templateFiles(name: string, template: Template): Promise<Record<string, string>> {
  const title = name.replace(/[<>&"]/g, "");
  if (template === "empty") return {};
  // Its own copy of the kit, so a later one changes no app.
  const { default: kit } = await import("virtual:app-kit");
  if (template === "react") {
    // The signed project stays self-contained, even after the dashboard upgrades React.
    const react = { ...(await import("virtual:react-template")).default };
    react["runtime.js"] ??= await reactSource();
    return {
      ...kit,
      ...Object.fromEntries(Object.entries(react).map(([file, code]) => [`/react/${file}`, code])),
      "/index.html": `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
    <meta name="color-scheme" content="light dark" />
    <link rel="stylesheet" href="/kit.css" />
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
    h("button", { className: "solid-btn", onClick: () => setCount(count + 1) }, \`Clicked \${count} times\`),
  );
}

createRoot(document.getElementById("root")).render(h(App));
`,
      "/style.css": `/* This app's own look, over the kit's (kit.css), in the kit's tokens. */
main {
  padding: 24px;
}
`,
    };
  }
  return { ...kit, ...starterFiles(title) };
}

/** `icon` is an SVG, saved as the app's icon file; without one the app shows its letter. `files` go over the template's, with a forked build's `assets`. */
export async function createDevApp(
  name: string,
  template: Template = "html",
  { id = newDevAppId(), icon, files, assets, madeBy }: { id?: string; icon?: string; files?: Record<string, string>; assets?: Record<string, Uint8Array>; madeBy?: string } = {},
): Promise<DevApp> {
  const clean = name.trim();
  if (!clean) throw new Error("A dev app needs a name");
  const now = Date.now();
  const signingKey = await createSigningKey();
  const app: DevApp = {
    id,
    signingKey,
    name: clean,
    createdAt: now,
    updatedAt: now,
    files: { ...(await templateFiles(clean, template)), ...(icon && { [DEV_ICON]: icon }), ...files },
    ...(assets && Object.keys(assets).length ? { assets } : {}),
    ...(madeBy && { madeBy }),
  };
  await committed((await store("readwrite")).put(app));
  notify({ id: app.id, kind: "created" });
  return app;
}

/**
 * A build's files as a dev app keeps them, from its .wbn (signed or not): its text by path, and the rest (a font, an
 * image) as bytes of their own. Text is what reads as UTF-8, kept to the byte, so packing it again changes nothing.
 */
export function buildFiles(bytes: Uint8Array): Required<Pick<DevApp, "files" | "assets">> {
  return textAndAssets(packedFiles(readWbn(innerBundle(bytes))));
}

function textAndAssets(entries: Iterable<{ path: string; body: Uint8Array | string }>): Required<Pick<DevApp, "files" | "assets">> {
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const files: Record<string, string> = {};
  const assets: Record<string, Uint8Array> = {};
  for (const { path, body } of entries) {
    if (typeof body === "string") files[path] = body;
    else {
      try {
        files[path] = text.decode(body);
      } catch {
        // Its own bytes: a view would take the whole bundle (or archive) into the dev app's record with it.
        assets[path] = body.slice();
      }
    }
  }
  return { files, assets };
}

/**
 * A .zip's files as a new draft (Add's "Zip file…"; the Code panel's Download zip writes one): text as files to edit,
 * the rest kept as they are. A zip of a folder holds everything inside that folder, which isn't part of the app, and a
 * Mac adds its own entries; neither is kept. Named by the manifest in it, else for the file. A manifest that names
 * a DID is made a fork's (fork-bundle.ts), so the draft runs as the person's own app.
 */
export async function zipToDraft(file: File): Promise<DevApp> {
  const { unzipSync } = await import("fflate");
  let size = 0;
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(new Uint8Array(await file.arrayBuffer()), {
      filter: (entry) => {
        if (entry.name.endsWith("/") || entry.name.startsWith("__MACOSX/") || entry.name.split("/").pop() === ".DS_Store") return false;
        if ((size += entry.originalSize) > ZIP_MAX_BYTES) throw new Error("big");
        return true;
      },
    });
  } catch (e) {
    throw new Error(e instanceof Error && e.message === "big" ? `${file.name} holds more than 32 MB.` : `${file.name} isn't a .zip file.`);
  }
  const names = Object.keys(entries);
  if (!names.length) throw new Error(`${file.name} has no files in it.`);
  const folder = `${names[0]!.split("/")[0]}/`;
  const inside = names.every((name) => name.startsWith(folder)) ? folder.length : 0;
  const made = textAndAssets(names.map((name) => ({ path: normalizePath(name.slice(inside)), body: entries[name]! })));
  let name: string | undefined;
  try {
    const at = "/manifest.webmanifest" in made.files ? "/manifest.webmanifest" : "/manifest.json";
    const manifest = JSON.parse(made.files[at] ?? "null") as { name?: unknown; short_name?: unknown; version?: unknown; alto?: unknown; appos?: unknown } | null;
    name = [manifest?.name, manifest?.short_name].find((n): n is string => typeof n === "string" && !!n.trim());
    // A published app's files (an installed app's Download zip) name its DID, which a draft's key can't sign as: the
    // draft is a fork of it, as Fork to App drafts makes one.
    const alto = platformFields(manifest);
    const did = alto?.did;
    if (manifest && typeof did === "string") {
      const from = { did, name, ...(typeof manifest.version === "string" && { version: manifest.version }), ...(Number.isInteger(alto?.build) && { build: alto!.build as number }) };
      made.files[at] = `${JSON.stringify(forkedManifest(manifest, from, new Date().toISOString().slice(0, 10)), null, 2)}\n`;
    }
  } catch {
    // Not a manifest that reads: named for the file.
  }
  return createDevApp(name ?? (file.name.replace(/\.zip$/i, "").trim() || "App"), "empty", made);
}

/**
 * A fork of an app as a draft, to edit: the files of its signed build `bytes`, as built, with its manifest as a fork's
 * (fork-bundle.ts: no alto.did or update feed, and `from` in alto.heritage), so the draft is the person's own app
 * and never follows the original. The original stays as it is. Not for a build Alto's packer didn't write.
 */
export async function forkToDraft(bytes: ArrayBuffer, from: ForkedFrom & { name: string }): Promise<DevApp> {
  const wbn = forkWbn(innerBundle(new Uint8Array(bytes)), from);
  if (!wbn) throw new Error(`${from.name} can't be forked yet: its bundle wasn't packed with Alto's packer.`);
  return createDevApp(from.name, "empty", buildFiles(wbn));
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
  const s = await store("readwrite");
  const tx = s.transaction;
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

/** Writes `files` in one go, by their normalized paths, null deleting one; `check` throws to keep them all as they were. */
export async function writeFiles(id: string, files: Record<string, string | null>, check: (after: Record<string, string>) => void): Promise<void> {
  await change(id, (app) => {
    const after = { ...app.files };
    for (const [path, text] of Object.entries(files)) {
      if (text === null) delete after[path];
      else after[path] = text;
    }
    check(after);
    app.files = after;
    app.updatedAt = Date.now();
  });
  notify({ id, kind: "file" });
}

/**
 * Lets the app `did` read and change the dev app's files (alto.drafts). What the person allowed the draft was for the code
 * it had, not for this app's: it ends first, and the draft, which starts again, asks for each with this app's name.
 */
export async function letIntoDraft(id: string, did: string): Promise<void> {
  const draft = await getDevApp(id);
  if (!draft || draft.madeBy === did || draft.letIn?.includes(did)) return;
  await endGrants(draft.signingKey);
  await change(id, (app) => {
    app.letIn = [...new Set([...(app.letIn ?? []), did])];
    app.updatedAt = Date.now();
  });
  notify({ id, kind: "file" });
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

/** Moves a file to another path, which no file may have yet. The path it has now. */
export async function renameFile(id: string, from: string, to: string): Promise<string> {
  const a = normalizePath(from);
  const b = normalizePath(to);
  if (a === b) return b;
  await change(id, (app) => {
    if (!(a in app.files)) throw new Error(`No file ${a} in ${app.name}`);
    if (b in app.files) throw new Error(`There is already a file at ${b}`);
    const { [a]: content, ...rest } = app.files;
    app.files = { ...rest, [b]: content };
    app.updatedAt = Date.now();
  });
  notify({ id, path: b, kind: "file" });
  return b;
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
    if (release && !(await (await import("../apps/records/store")).listApps()).some((a) => a.bundleId === release)) await deleteKey(release);
  }
  forgetKept(codeKey(id));
  notify({ id, kind: "removed" });
}

/** Packs a dev app's files into an unsigned .wbn. */
function packDevApp(app: DevApp): Uint8Array {
  return packFiles([...Object.entries(app.files), ...Object.entries(app.assets ?? {})].map(([path, body]) => ({ path, body })));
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
