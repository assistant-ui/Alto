// The web app manifest appOS's build tools write for an app that has none: the Vite plugin (vite.ts) and the Next.js
// adapter (next/adapter.ts) name an app the same way. appOS still requires a manifest; this is what the build writes
// when the app's source has none. It names no icon: appOS then takes the page's <link rel="icon"> or /favicon.*, and
// draws one from the name without either. Both also declare an app's server in its manifest here (declareServer).
// Node only.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { liveHtml } from "../../../workers/dashboard/src/lib/swbn/boot-manifest.ts";

interface DefaultManifest {
  name: string;
  start_url: string;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
/** `text` with its HTML character references read (`&lt;`, `&#x27;`, `&#60;`). */
export const unescapeHtml = (text: string) =>
  text.replace(/&(?:#[xX]([0-9a-fA-F]+)|#(\d+)|(amp|lt|gt|quot|apos));/g, (_, hex, dec, name) =>
    name ? ENTITIES[name] : String.fromCodePoint(Math.min(parseInt(hex ?? dec, hex ? 16 : 10), 0x10ffff)),
  );

/**
 * The manifest for an app with none: named for its page's <title>, else its package.json name (without an npm scope),
 * else `fallback`; it starts at "/".
 */
export function defaultManifest(projectDir: string, html: string, fallback: string): DefaultManifest {
  // The title the page shows: not one in a comment, a <template> or a script's text.
  const raw = /<title[^>]*>([^<]*)<\/title>/i.exec(liveHtml(html))?.[1];
  const title = raw === undefined ? undefined : unescapeHtml(raw).replace(/\s+/g, " ").trim();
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

/** Where both build tools bundle an app's server, in its build's output (next/page.ts fetches it at /_appos/server.js). */
export const SERVER_MAIN = "_appos/server.js";

/** Adds appos.server ({ main: SERVER_MAIN, routes }) to the manifest file, keeping what it declares. */
export function declareServer(manifestFile: string, routes: string[]): void {
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  manifest.appos = { ...manifest.appos, server: { main: SERVER_MAIN, routes } };
  writeFileSync(manifestFile, JSON.stringify(manifest));
}
