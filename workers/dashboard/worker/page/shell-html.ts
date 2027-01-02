import { cachedResponse, type CachedAsset } from "../../../../packages/protocol/src/cached-asset";
import type { Env } from "../env";

interface CachedShellHtml extends CachedAsset {
  linkHeader?: string;
  firstScripts?: string;
}

// Settled shell index.html per isolate, skipping env.ASSETS.fetch() on warm SPA navigations (each deploy starts fresh isolates).
export let cachedShell: CachedShellHtml | undefined;
let homeShell: CachedShellHtml | undefined;

/** The page's own scripts and styles under `dir` (the shell's /assets/, the landing page's /explore/assets/) as a Link header. */
export function extractShellLinks(html: string, dir = "/"): string | undefined {
  const links: string[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/<[^>]*\b(?:href|src)="(\/[^"]+\.(?:css|js))"[^>]*>/g)) {
    // One the page itself preloads with its integrity: asked for without it here, the browser refuses the page's own.
    if (!m[1]!.startsWith(`${dir}assets/`) || /\bintegrity=/.test(m[0])) continue;
    const asset = m[1]!;
    if (seen.has(asset)) continue;
    seen.add(asset);
    links.push(
      asset.endsWith(".css")
        ? `<${asset}>; rel=preload; as=style; crossorigin`
        : `<${asset}>; rel=modulepreload; crossorigin${m[0].includes('fetchpriority="high"') ? "; fetchpriority=high" : ""}`,
    );
  }
  return links.length ? links.join(", ") : undefined;
}

export async function loadShellHtml(env: Env, url: string): Promise<CachedShellHtml | undefined> {
  const home = new URL(url).pathname === "/";
  if (cachedShell) return home ? homeShell : cachedShell;
  try {
    const r = await env.ASSETS.fetch(new Request(new URL("/", url)));
    if (!r.ok || !(r.headers.get("Content-Type") ?? "").startsWith("text/html")) return undefined;
    const body = await r.arrayBuffer();
    const html = new TextDecoder().decode(body);
    // A file link shares the entry with Home. Keep Home's preload tags out of both
    // its document and its Link header, whichever address this isolate served first.
    const page = (source: string): CachedShellHtml => {
      const linkHeader = extractShellLinks(source);
      return {
        body: source === html ? body : new TextEncoder().encode(source).buffer,
        contentType: r.headers.get("Content-Type") ?? "text/html; charset=utf-8",
        etag: r.headers.get("ETag") ?? undefined,
        linkHeader,
        firstScripts: html.match(/<meta name="first-home-scripts" content="('sha256-[A-Za-z0-9+/]{43}=' 'sha256-[A-Za-z0-9+/]{43}=')">/)?.[1],
        headers: linkHeader ? { Link: linkHeader } : undefined,
      };
    };
    homeShell = page(html);
    cachedShell = page(html.replace(/\s*<link\b[^>]*\bdata-home=""[^>]*>/g, ""));
    return home ? homeShell : cachedShell;
  } catch {
    return undefined;
  }
}

/** Home in the page itself, as the build drew it, and the hashes of its scripts, which show it and Welcome over it, for the page's policy. */
export let firstPage: (CachedAsset & { scripts: string }) | undefined;
export async function loadFirstPage(env: Env, url: string) {
  if (firstPage) return firstPage;
  const compressed = async () => {
    const r = await env.ASSETS.fetch(new Request(new URL("/first-home.html.br", url)));
    if (!r.ok || (r.headers.get("Content-Type") ?? "").startsWith("text/html")) {
      void r.body?.cancel();
      return undefined;
    }
    return { body: await r.arrayBuffer(), etag: r.headers.get("ETag") ?? undefined };
  };
  const [shell, small] = await Promise.all([loadShellHtml(env, url), compressed().catch(() => undefined)]);
  if (!shell?.firstScripts || !small?.body.byteLength) return shell;
  return (firstPage = { ...small, contentType: shell.contentType, headers: shell.headers, scripts: shell.firstScripts });
}

/** That page, compressed as the build has it. Cloudflare compresses none of our pages (no-transform). */
export function firstHome(page: CachedAsset, request: Request): Response {
  const res = cachedResponse(page, request);
  if (res.status !== 200) return res;
  const headers = new Headers(res.headers);
  headers.set("Content-Encoding", "br");
  headers.append("Vary", "Accept-Encoding");
  return new Response(res.body, { headers, encodeBody: "manual" } as ResponseInit);
}
