import crypto from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { withBuild } from "../../app-bundle/src/pack.ts";
import { manifestPath } from "../../app-bundle/src/swbn/boot-manifest.ts";
import { buildFloorFromDidDocument, parseDid, updateFeedsFromDidDocument } from "../../app-bundle/src/swbn/identity.ts";
import { isSigned } from "../../app-bundle/src/swbn/integrity.ts";
import { platformFields } from "../../app-bundle/src/swbn/platform-key.ts";
import { MAX_BUILD, minimumBuildError, parseBuild } from "../../app-bundle/src/swbn/release.ts";
import { readWbn, wbnText } from "../../app-bundle/src/swbn/wbn.ts";
import { fetchMessage } from "../src/printable.ts";
import { die, pathArg } from "./arguments.mjs";
import { devKey, keysDir, readKey, resolveDid, signBundle } from "./keys.mjs";

export const isBuild = (v) => parseBuild(v) !== undefined;

/** manifest.alto.did of a manifest wbnManifest found, if set. */
export function declaredDid(manifest) {
  const did = platformFields(manifest?.json)?.did;
  if (did === undefined) return undefined;
  if (typeof did !== "string") die(`${manifest.path}: alto.did must be a string.`);
  return did;
}

// --- Builds: every bundle signed here has one (alto.build)

/**
 * The manifest of a .wbn, as { path, json }: the file its primary page links (manifestPath), the only
 * place Alto reads a new build's manifest from. Without one Alto can read, { why }: what a command that needs it says.
 */
export function readManifest(wbn, wbnRead = readWbn(wbn)) {
  const { primary } = wbnRead;
  const read = wbnText(wbnRead);
  const html = read(primary ?? "/") ?? read("/index.html");
  if (html === undefined) return { why: "The app has no index.html, whose link names its web app manifest." };
  const path = manifestPath(html, primary ?? "/");
  if (!path) {
    return { why: 'The app\'s index.html links no web app manifest. Put <link rel="manifest" href="/manifest.webmanifest"> in its <head> and that file beside it, then build or pack the app again. (alto-sdk pack adds the link since @alto-os/sdk 0.0.11.)' };
  }
  const text = read(path);
  if (text === undefined) return { why: `The app's index.html links the web app manifest ${path}, but that file isn't in the app. Add it, or link the one the app has.` };
  try {
    const json = JSON.parse(text);
    return json && typeof json === "object" && !Array.isArray(json) ? { path, json } : { why: `The app's web app manifest ${path} isn't a JSON object ({ "name": … }).` };
  } catch (e) {
    return { why: `The app's web app manifest ${path} isn't valid JSON: ${e.message}` };
  }
}

/** readManifest's { path, json }, or undefined. */
export function wbnManifest(wbn, reader) {
  const found = readManifest(wbn, reader);
  return found.why === undefined ? found : undefined;
}

/**
 * Checks alto.build and alto.minimumBuild before signing, as the sandbox does after signing.
 */
export function checkBuilds(json, where) {
  const build = platformFields(json)?.build;
  if (build !== undefined && !isBuild(build)) die(`${where}: alto.build must be a whole number from 1 to ${MAX_BUILD}, got ${JSON.stringify(build)}.`);
  const problem = minimumBuildError(platformFields(json)?.minimumBuild, build);
  if (problem) die(`${where}: ${problem}`);
}

/** The .wbn `wbn`, which has a manifest, with its alto.build set to `build` (pack.ts withBuild); dies for one alto didn't pack. */
export function stamped(wbn, build) {
  const out = withBuild(wbn, build);
  if (!out) die("This .wbn wasn't packed by alto, so its manifest can't be given a build here. Put alto.build in its manifest, or sign its folder.");
  const found = wbnManifest(out);
  checkBuilds(found.json, found.path);
  return Buffer.from(out);
}

/** The highest build a feed at `url` lists; 0 when nothing is served there yet (404). Dies when it can't be read. */
async function liveFeedTop(url, what) {
  let res;
  try {
    res = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    die(
      `Could not read ${what} (${url}): ${fetchMessage(e)}. The next build goes above the builds it lists, so it must be readable.`,
    );
  }
  if (res.status === 404) {
    await res.body?.cancel().catch(() => {});
    console.error(`Note: nothing is served at ${what} (${url}) yet.`);
    return 0;
  }
  if (!res.ok) die(`${what} (${url}) answered ${res.status}. The next build goes above the builds it lists, so it must be readable.`);
  let list;
  try {
    list = await res.json();
  } catch {
    die(`${what} (${url}) is not JSON.`);
  }
  if (!list || !Array.isArray(list.versions)) die(`${what} (${url}) is not { "versions": [...] }.`);
  return Math.max(0, ...list.versions.map((v) => (isBuild(v?.build) ? v.build : 0)));
}

/** The feeds a manifest names (alto.update, alto.channels), as [what, url]. */
export function feedUrls(json) {
  const alto = platformFields(json);
  const channels = alto?.channels && typeof alto.channels === "object" ? alto.channels : {};
  return [["alto.update", alto?.update], ...Object.entries(channels).map(([n, u]) => [`alto.channels.${n}`, u])].filter(([, u]) => typeof u === "string");
}

/** 1 + the highest build the manifest's live feeds list (and `local`, more already known), or undefined when it names none. */
export async function nextFromFeeds(json, local = 0) {
  const feeds = feedUrls(json);
  if (!feeds.length && !local) return undefined;
  const tops = await Promise.all(feeds.map(([what, url]) => liveFeedTop(url, what)));
  const next = Math.max(local, ...tops) + 1;
  if (next > MAX_BUILD) die(`The next build would be ${next}, above ${MAX_BUILD}.`);
  return next;
}

/**
 * push and dev's build counter for an app (its DID), beside the signing keys: each signing takes the next. A copy
 * refuses another bundle under a build number it ran, and dev signs every save anew, so its saves can't share one.
 */
function counterBuild(did, own) {
  const dir = join(keysDir(), "builds");
  const file = join(dir, `${crypto.createHash("sha256").update(did).digest("hex").slice(0, 16)}.json`);
  // None yet: above the manifest's own build, which an earlier push may have signed already.
  let last = own ?? 0;
  try {
    last = parseBuild(JSON.parse(readFileSync(file, "utf8")).build) ?? last;
  } catch {
    // None yet.
  }
  const build = Math.max(last + 1, own ?? 1);
  if (build > MAX_BUILD) die(`${did}'s next build would be ${build}, above ${MAX_BUILD}.`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(`${file}.part`, `${JSON.stringify({ did, build })}\n`);
  renameSync(`${file}.part`, file);
  return build;
}

/**
 * A did:web or did:plc document must be readable from a browser: the app's sandbox reads it there, straight from its
 * host (browserDidFetch), so no server of Alto's learns which app runs. Refuses a host that doesn't send
 * the header and warns when nothing is served there yet. Returns the document's build floor (an AltoUpdates entry's
 * minimumBuild, buildFloorFromDidDocument), for checkDidFloor, and its feeds (updateFeedsFromDidDocument).
 */
export async function checkDidCors(did) {
  const parsed = parseDid(did);
  if (!parsed || parsed.method === "key") return;
  const header = "Access-Control-Allow-Origin: *";
  let res;
  try {
    res = await fetch(parsed.url, {
      headers: { origin: "https://check.apps.auiusercontent.com", accept: "application/did+json, application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    die(
      `Could not read ${parsed.url} (${fetchMessage(e)}). Alto reads it from the browser: it must be reachable over https, with no redirects, and send\n\n  ${header}\n`,
    );
  }
  if (res.status === 404) {
    await res.body?.cancel().catch(() => {});
    console.error(`Warning: nothing is served at ${parsed.url} yet. Serve ${did}'s DID document there, with the header\n\n  ${header}\n`);
    return undefined;
  }
  if (res.headers.get("access-control-allow-origin") !== "*") {
    await res.body?.cancel().catch(() => {});
    die(`${parsed.url} must send the header\n\n  ${header}\n\nThe app's sandbox reads it from the browser to check who may sign ${did}: without it, the app doesn't install.`);
  }
  const doc = await res.json().catch(() => undefined);
  return { floor: buildFloorFromDidDocument(doc, did), feeds: updateFeedsFromDidDocument(doc, did) };
}

/**
 * Refuses build `build` of `did` below its DID document's floor (checkDidCors): every copy would refuse it, and while no
 * build at or above the floor is published, the app opens nowhere. A floor goes in the document only after such a build.
 */
export function checkDidFloor(did, floor, build) {
  if (floor !== undefined && (build ?? 0) < floor) {
    die(`${did}'s DID document sets minimumBuild ${floor}, above this build (${build ?? "none"}): every copy would refuse it. Publish build ${floor} or higher, or lower the floor in the document.`);
  }
}

export async function signFor(path, bytes, declared, opts, variant) {
  if (isSigned(bytes)) return bytes;
  const key = opts.key ? readKey(pathArg(opts.key)) : devKey(path, variant);
  const did = resolveDid(opts.did, key, declared);
  if (!corsChecked.has(did)) corsChecked.set(did, await checkDidCors(did));
  const manifest = wbnManifest(bytes);
  checkBuilds(manifest?.json, manifest?.path ?? path);
  const own = platformFields(manifest?.json)?.build;
  // The next build from the counter: when the manifest has none, and with the dev key on every signing (its saves
  // would share the manifest's own otherwise, and a copy refuses a second bundle under a build it ran).
  if (manifest && (own === undefined || !opts.key)) {
    const build = counterBuild(did, own);
    bytes = stamped(bytes, build);
    checkDidFloor(did, corsChecked.get(did)?.floor, build);
    console.error(`Signed as ${did}, build ${build}`);
  } else {
    if (manifest) checkDidFloor(did, corsChecked.get(did)?.floor, own);
    console.error(`Signed as ${did}`);
  }
  return signBundle(bytes, key, did);
}
/** DIDs whose document's host checkDidCors found readable (alto dev signs on every change), with their floors and feeds. */
const corsChecked = new Map();
