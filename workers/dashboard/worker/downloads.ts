import type { Env } from "./env";

/** /static/video/<name>-<the start of its SHA-256>.mp4: a video of the site, which is in the bucket. The assets binding answers no ranges. */
export const SITE_VIDEO = /^\/static\/(video\/[a-z0-9-]+-[0-9a-f]{12}\.mp4)$/;

/** GET or HEAD of one, for anyone, by the range asked for, as Safari plays no video it can't have in parts. Its name is its bytes', so it is kept for good. */
export async function siteVideo(request: Request, env: Env, key: string): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  const notFound = () => new Response("Not found\n", { status: 404, headers: { "Cache-Control": "no-store" } });
  const info = await env.DOWNLOADS?.head(key);
  if (!info) return notFound();
  const headers = new Headers({ "Content-Type": "video/mp4", ETag: info.httpEtag, "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" });
  return immutableFile(request, env, key, info.size, headers, notFound);
}

async function immutableFile(request: Request, env: Env, key: string, size: number, headers: Headers, notFound: () => Response): Promise<Response> {
  headers.set("Accept-Ranges", "bytes");
  const match = request.headers.get("If-Range");
  // "-n" is the last n bytes; "n-" runs to the end. Anything else, several ranges too, gets the whole file.
  const [, from, to] = (request.method === "GET" && (match === null || match === headers.get("ETag")) && /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("Range") ?? "")) || [];
  let start = 0, end = size - 1;
  const part = !!(from || to);
  if (part) {
    start = from ? Number(from) : Math.max(size - Number(to), 0);
    end = from && to ? Math.min(Number(to), size - 1) : size - 1;
    if (start > end) return new Response(null, { status: 416, headers: { "Accept-Ranges": "bytes", "Content-Range": `bytes */${size}` } });
    headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  }
  headers.set("Content-Length", String(end - start + 1));
  if (request.method === "HEAD") return new Response(null, { headers });
  const object = await env.DOWNLOADS!.get(key, part ? { range: { offset: start, length: end - start + 1 } } : undefined);
  return object ? new Response(object.body, { status: part ? 206 : 200, headers }) : notFound();
}

/** What's new's files: the days, each of them, and the feed. */
export const WHATS_NEW_FILE = /^\/(whats-new\/(?:(?:index|\d{4}-\d\d-\d\d)\.json|feed\.xml))$/;

/** GET or HEAD of one, for anyone, other sites too. They change without a release, today's every hour, so a browser asks each time. */
export async function whatsNewFile(request: Request, env: Env, key: string): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  const object = await env.DOWNLOADS?.get(key);
  if (!object) return new Response("Not found\n", { status: 404, headers: { "Cache-Control": "no-store" } });
  if (request.method === "HEAD") void object.body.cancel();
  return new Response(request.method === "HEAD" ? null : object.body, {
    headers: { "Content-Type": key.endsWith(".xml") ? "application/rss+xml; charset=utf-8" : "application/json", "Cache-Control": "no-cache", ETag: object.httpEtag, "Access-Control-Allow-Origin": "*", "X-Content-Type-Options": "nosniff" },
  });
}

/** The Mac apps people download, by their folder in the site and in the bucket: Alto, and Agentbase, whose place it takes. */
const MAC_APPS: Record<string, string> = { desktop: "Alto", agentbase: "Agentbase" };
/** What a Mac app has there, by its ending. `altoBuild`: only a build of Alto's own address has it. */
const MAC_KINDS: Record<string, { type: string; altoBuild: boolean }> = {
  json: { type: "application/json", altoBuild: false }, // The manifest names the newest build.
  zip: { type: "application/zip", altoBuild: false }, // The zip holds the app.
  dmg: { type: "application/x-apple-diskimage", altoBuild: false }, // The disk image holds the app to drag into Applications.
  blocks: { type: "application/octet-stream", altoBuild: true }, // Which blocks the build's zip is made of.
  runtime: { type: "application/zip", altoBuild: true }, // The agent runtime, a zip under another name.
};
const MAC_FILE = new RegExp(`^/(desktop|agentbase)/((Alto|Agentbase)-mac(-[0-9a-f]{16})?\\.(${Object.keys(MAC_KINDS).join("|")}))$`);

/** A build handed to a few people: in a folder of the bucket under a name of chance, which is nowhere but with them. The manifest, or a build's own file. */
const CHANNEL_FILE = /^\/(desktop\/[0-9a-f]{32}\/app(?:\.(json)|-[0-9a-f]{16}\.(zip|blocks)))$/;

/** GET or HEAD for anyone. The newest zip and disk image lead to a build's own address so a download can resume. */
export async function macDownload(request: Request, env: Env, pathname: string): Promise<Response> {
  const notFound = () => Response.json({ error: "not-found" }, { status: 404 });
  const [, channelKey, manifestKind, buildKind] = CHANNEL_FILE.exec(pathname) ?? [];
  if (channelKey) {
    const answer = await bucketFile(request, env, channelKey, MAC_KINDS[(manifestKind ?? buildKind)!]!.type, !!buildKind, notFound);
    if (answer.ok) answer.headers.set("X-Robots-Tag", "noindex");
    return answer;
  }
  const [, folder, name, app, build, kind] = MAC_FILE.exec(pathname) ?? [];
  if (!folder || !name || MAC_APPS[folder] !== app || (build && kind === "json") || !env.DOWNLOADS) return notFound();
  const { type, altoBuild } = MAC_KINDS[kind!]!;
  if (altoBuild && (!build || app !== "Alto")) return notFound();
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  if (!build && kind !== "json") {
    const manifest = await env.DOWNLOADS.get(`${folder}/${app}-mac.json`);
    const newest = manifest && (await manifest.json<{ file?: unknown; dmg?: { file?: unknown } }>());
    // A new build is out as a zip some minutes before its disk image is: the image's address leads to that meanwhile.
    const want = kind === "dmg" && !newest?.dmg ? "zip" : kind;
    const named = want === "zip" ? newest?.file : newest?.dmg?.file;
    if (typeof named !== "string") return notFound();
    const location = `/${folder}/${named}`;
    const [, , , of, hash, as] = MAC_FILE.exec(location) ?? [];
    if (!hash || of !== app || as !== want) return notFound();
    return new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store" } });
  }
  const answer = await bucketFile(request, env, `${folder}/${name}`, type, !!build, notFound);
  if (answer.ok && (kind === "zip" || kind === "dmg")) answer.headers.set("Content-Disposition", `attachment; filename="${app}.${kind}"`);
  return answer;
}

/** GET or HEAD of a file of the bucket. `build`: its name is its bytes', so it is kept for good and can be had in parts. */
async function bucketFile(request: Request, env: Env, key: string, type: string, build: boolean, notFound: () => Response): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  const bucket = env.DOWNLOADS;
  if (!bucket) return notFound();
  const download = request.method === "GET" && !(build && request.headers.has("Range")) ? await bucket.get(key) : undefined;
  const object = download === undefined ? await bucket.head(key) : download;
  if (!object) return notFound();
  const headers = new Headers({
    "Content-Type": object.httpMetadata?.contentType ?? type,
    "Content-Length": String(object.size),
    ETag: object.httpEtag,
    "Cache-Control": build ? "public, max-age=31536000, immutable" : "no-cache",
    "X-Content-Type-Options": "nosniff",
  });
  if (build) {
    if (!download) return immutableFile(request, env, key, object.size, headers, notFound);
    headers.set("Accept-Ranges", "bytes");
  }
  return new Response(download?.body ?? null, { headers });
}
