/**
 * How the CLI reaches a file of any app (docs/appos-cli.md, "What moves, what stays the app's"): `GET <file>/agent`.
 *   - `mcp`: the platform answers for a build that declares `appos.mcp` (docs/backend.md, "MCP"): the file's MCP
 *     server, which this CLI calls at `<file>/mcp` with its sign-in (the file's CLI URL, which its app token covers).
 *   - `cli`: the app answers itself: its commands at `cli` (a URL relative to the file's, or one on its origin), run as
 *     `command`. The Board's (its Board module, cli.ts).
 * The files attached here that aren't boards (boards.json, the Board module's) are in `files.json`, by command.
 */
import { BOARD_APP, addressOf } from "./address.ts";
import { Usage } from "./args.ts";
import { SignedOut, bearer, deviceToken, forgetToken } from "./auth.ts";
import { configDir, readJson, writeJson, type BoardEntry } from "./config.ts";
import { join } from "node:path";

export type Surface =
  | { surface: "mcp"; mcp: string }
  | { surface: "cli"; cli: string; command?: string; hooks: string[]; contract?: number };

/** A file attached here that isn't a board: its CLI URL, its app, the command it runs as and how. */
export type FileEntry = {
  url: string;
  app: string;
  command: string;
  surface: Surface["surface"];
  /** Where its MCP server or its commands are. */
  endpoint: string;
  /** Every session follows it, or only after `appos connect <command>` (docs/appos-cli.md, "Always or on demand"). */
  follow: "always" | "on-demand";
  attachedAt: number;
};

const filesFile = () => join(configDir(), "files.json");
export const files = (): Record<string, FileEntry> => readJson<{ files?: Record<string, FileEntry> }>(filesFile(), {}).files ?? {};
export const saveFiles = (all: Record<string, FileEntry>) => writeJson(filesFile(), { files: all });

export const NOTHING_THERE = "No file at that address you can open.";

/** A file's app and CLI URL, from its CLI URL, the page's URL appOS opened it at, or its address (looked up as you). */
export async function lookupFile(raw: string, fetcher: typeof fetch = fetch): Promise<{ url: string; app: string; id: string }> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Usage(`Not a URL: ${raw.slice(0, 200)}`);
  }
  const host = url.origin;
  const cli = /^\/api\/cloud\/cli\/app\/([^/]+)\/actor\/([^/]+)\/?$/.exec(url.pathname);
  const page = /^\/a\/([^/]+)\/([^/]+)\/?$/.exec(url.pathname);
  const found = cli ?? page;
  const make = (app: string, id: string) => {
    if (!app.startsWith("did:") || !/^[A-Za-z0-9._:-]+$/.test(id)) throw new Usage(NOTHING_THERE);
    return { url: `${host}/api/cloud/cli/app/${encodeURIComponent(app)}/actor/${id}`, app, id };
  };
  if (found) {
    try {
      return make(decodeURIComponent(found[1]!), decodeURIComponent(found[2]!));
    } catch (error) {
      if (error instanceof Usage) throw error;
      throw new Usage(NOTHING_THERE);
    }
  }
  const path = addressOf(url);
  if (!path) throw new Usage(NOTHING_THERE);
  const response = await fetcher(`${host}/api/cloud/cli/path?p=${encodeURIComponent(path)}`, {
    headers: { authorization: `Bearer ${await deviceToken(host, fetcher)}`, accept: "application/json" },
  });
  if (response.status === 401) throw new SignedOut(host, `${host} refused your sign-in. Run: appos login ${host}`);
  if (response.status === 404) throw new Usage(NOTHING_THERE);
  if (!response.ok) throw new Error(`${host} didn't look the address up (${response.status}).`);
  const file = (await response.json().catch(() => null)) as { app?: unknown; id?: unknown } | null;
  if (typeof file?.app !== "string" || typeof file.id !== "string") throw new Usage(NOTHING_THERE);
  return make(file.app, file.id);
}

/** Whether a file is the Board's (its Board module attaches it, as `board attach` did). */
export const isBoard = (app: string) => app === BOARD_APP;

/** An endpoint the answer names, as this CLI reaches it: on the file's own origin, relative to the file's URL. */
function endpointOf(raw: unknown, file: string, fallback: string): string | undefined {
  if (typeof raw !== "string" || !raw) return `${file}/${fallback}`;
  const base = `${file.replace(/\/+$/, "")}/`;
  if (!URL.canParse(raw, base)) return undefined;
  const at = new URL(raw, base);
  if (at.origin !== new URL(file).origin) return undefined;
  return at.href;
}

/**
 * `GET <file>/agent`, signed in as the CLI is (the file's app token): how to reach it, or undefined when it serves no
 * agent surface (a 404: an app with neither an MCP server nor an answer of its own, or a build from before it).
 * The MCP server is called at the file's CLI URL (`<file>/mcp`), whatever address the answer names it by: that is the
 * path this CLI's sign-in covers.
 */
export async function surfaceOf(file: string, fetcher: typeof fetch = fetch, retried = false): Promise<Surface | undefined> {
  const entry: BoardEntry = { url: file, name: "" };
  const response = await fetcher(`${file.replace(/\/+$/, "")}/agent`, { headers: { authorization: `Bearer ${await bearer(entry, fetcher)}`, accept: "application/json" } });
  if (response.status === 401 && !retried) {
    forgetToken(entry);
    return surfaceOf(file, fetcher, true);
  }
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`${new URL(file).origin} didn't say how to reach this file (${response.status}).`);
  const body = (await response.json().catch(() => null)) as { surface?: unknown; mcp?: unknown; cli?: unknown; command?: unknown; hooks?: unknown; contract?: unknown } | null;
  if (body?.surface === "mcp") return { surface: "mcp", mcp: `${file.replace(/\/+$/, "")}/mcp` };
  if (body?.surface === "cli") {
    const cli = endpointOf(body.cli, file, "cli");
    if (!cli) throw new Error(`This file names its commands somewhere other than its own origin: not taken.`);
    const command = typeof body.command === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(body.command) ? body.command : undefined;
    const hooks = Array.isArray(body.hooks) ? body.hooks.filter((h): h is string => typeof h === "string").slice(0, 20) : [];
    return { surface: "cli", cli, ...(command && { command }), hooks, ...(typeof body.contract === "number" && { contract: body.contract }) };
  }
  return undefined;
}

/** The command a file of `app` runs as, by default: the last part of a did:web (`did:web:…:apps:harvest` → harvest). */
export function commandOf(app: string): string | undefined {
  if (!app.startsWith("did:web:")) return undefined;
  const last = decodeURIComponent(app.split(":").at(-1) ?? "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  return /^[a-z][a-z0-9-]{0,31}$/.test(last) ? last : undefined;
}
