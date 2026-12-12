// The web app manifest appOS's build tools write for an app that has none: the Vite plugin (vite.ts) and the Next.js
// adapter (next/adapter.ts) name an app the same way. appOS still requires a manifest; this is what the build writes
// when the app's source has none. It names no icon: appOS then takes the page's <link rel="icon"> or /favicon.*, and
// draws one from the name without either. Node only.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface DefaultManifest {
  name: string;
  start_url: string;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'" };

/**
 * The manifest for an app with none: named for its page's <title>, else its package.json name (without an npm scope),
 * else `fallback`; it starts at "/".
 */
export function defaultManifest(projectDir: string, html: string, fallback: string): DefaultManifest {
  const title = /<title[^>]*>([^<]*)<\/title>/i
    .exec(html)?.[1]
    .replace(/&(amp|lt|gt|quot|apos|#39);/g, (_, e: string) => ENTITIES[e])
    .replace(/\s+/g, " ")
    .trim();
  return { name: title || packageName(projectDir) || fallback, start_url: "/" };
}

function packageName(projectDir: string): string | undefined {
  const file = join(projectDir, "package.json");
  if (!existsSync(file)) return undefined;
  try {
    const name = JSON.parse(readFileSync(file, "utf8")).name;
    return typeof name === "string" ? name.replace(/^@[^/]+\//, "").trim() || undefined : undefined;
  } catch {
    return undefined;
  }
}

/** Whether an HTML page links a web app manifest (<link rel="manifest">). */
export function linksManifest(html: string): boolean {
  return (html.match(/<link\b[^>]*>/gi) ?? []).some((tag) =>
    (/\brel\s*=\s*["']?([^"'>]+)/i.exec(tag)?.[1] ?? "").toLowerCase().split(/\s+/).includes("manifest"),
  );
}
