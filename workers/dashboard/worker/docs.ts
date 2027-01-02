// The docs for agents, by Farm.js Mini: a page as Markdown for whoever asks for that, or one section of it, an MCP server that
// searches and reads the docs, what leads a program to it, and every page's text in one file. Nobody signs in for any of it. People get the
// docs as pages (./page/pages.ts), which the same Mini writes when the landing page is built (../explore/prerender-docs.tsx).
import { createHandler, type PublicHandler, type PublicPage } from "@farm.js/mini/node";
import { markdownPath, PAGES_FILE } from "../explore/doc-list";
import { docAt, movedDoc, pageAt, PAGES } from "../explore/pages";
import type { Env } from "./env";
import { isPageLoad } from "./request";

const SITE = "https://alto-os.com";

/** "mcp" is a reserved handle (packages/protocol/src/handles.ts), so no file's address is under it. */
const FILES = new Set(["/mcp", "/mcp/server-card", "/.well-known/ai-catalog.json", "/.well-known/ard.json", "/sitemap.xml", "/llms-full.txt"]);

/** Whether a request may be for what is here. A browser at /mcp gets the shell's page, and a page's old name its redirect. */
export function isForDocs(request: Request): boolean {
  const { pathname, search } = new URL(request.url);
  if (FILES.has(pathname)) return pathname !== "/mcp" || !isPageLoad(request);
  if ((request.method !== "GET" && request.method !== "HEAD") || movedDoc(pathname)) return false;
  if (pageAt(pathname) === "docs") return /\btext\/markdown\b/i.test(request.headers.get("Accept") ?? "");
  return /^\/explore\/docs\/[\w-]+\.md$/.test(pathname) && /[?&](?:outline|section)\b/.test(search);
}

/** The Link header of a page of the docs: its one address, for a search engine, and where its Markdown is. */
export function docLinks(pathname: string): string {
  const slug = docAt(pathname);
  return slug ? `<${SITE}/docs/${slug}>; rel="canonical", <${SITE}${markdownPath({ slug })}>; rel="alternate"; type="text/markdown"` : `<${SITE}/docs>; rel="canonical"`;
}

// Kept per isolate, as the shell's page is. Each request that comes before it is there reads the file itself: none may wait on another's.
let docs: PublicHandler | undefined;
async function loadDocs(env: Env, url: string): Promise<PublicHandler> {
  if (docs) return docs;
  const res = await env.ASSETS.fetch(new Request(new URL(PAGES_FILE, url)));
  const pages = (await res.json()) as Record<string, PublicPage>;
  // Only the sitemap names these. No page's HTML is asked for here.
  const page = (own: Partial<PublicPage>) => ({ ...own, default: () => "" }) as PublicPage;
  const others = Object.entries({ "/": "Alto", ...PAGES }).map(([path, title]) => [path, page({ metadata: { title } })]);
  return (docs = await createHandler({
    metadata: { url: SITE, title: "Alto docs", description: "Guides and API reference for Alto, a desktop in the browser." },
    pages: Object.fromEntries([...others, ...Object.entries(pages).map(([path, own]) => [path, page(own)])]),
  }));
}

/** The docs' answer to a request isForDocs takes; undefined where it would rather have the page than its Markdown. */
export async function docsAnswer(request: Request, env: Env): Promise<Response | undefined> {
  const res = await (await loadDocs(env, request.url)).fetch(request);
  return FILES.has(new URL(request.url).pathname) || res.headers.get("Content-Type")?.startsWith("text/markdown") ? res : undefined;
}
