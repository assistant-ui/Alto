/**
 * How the CLI reaches a file of any app: `GET <file>/agent`.
 *   - `mcp`: the platform answers for a build that declares `alto.mcp`: the file's MCP
 *     server, which this CLI calls at `<file>/mcp` with its sign-in (the file's CLI URL, which its app token covers).
 *   - `cli`: the app answers itself: its commands at `cli` (a URL relative to the file's, or one on its origin), run as
 *     `command`. The Board's (its Board module, cli.ts).
 * The files attached here that aren't boards (boards.json, the Board module's) are in `files.json`, by command.
 */
import { BOARD_APP, addressOf } from "./address.ts";
import { Usage } from "./args.ts";
import { SignedOut, bearer, deviceHeaders, forgetToken, loginCommand } from "./auth.ts";
import { configDir, readJson, writeJson, type BoardEntry } from "./config.ts";
import { join } from "node:path";

export type Surface =
  | { surface: "mcp"; mcp: string }
  | { surface: "cli"; cli: string; command?: string };

/** A file attached here that isn't a board: its CLI URL, its app, the command it runs as and how. */
export type FileEntry = {
  url: string;
  app: string;
  command: string;
  surface: Surface["surface"];
  /** Where its MCP server or its commands are. */
  endpoint: string;
  attachedAt: number;
};

const filesFile = () => join(configDir(), "files.json");
export const files = (): Record<string, FileEntry> => readJson<{ files?: Record<string, FileEntry> }>(filesFile(), {}).files ?? {};
export const saveFiles = (all: Record<string, FileEntry>) => writeJson(filesFile(), { files: all });

export function fileNamed(name: string): FileEntry | undefined {
  const all = files();
  return Object.hasOwn(all, name) ? all[name] : undefined;
}

const NOTHING_THERE = "No file at that address you can open.";

/** A file's app and CLI URL, from its CLI URL, the page's URL Alto opened it at, or its address (looked up as you). */
export async function lookupFile(raw: string): Promise<{ url: string; app: string; id: string }> {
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
  const to = `${host}/api/cloud/cli/path?p=${encodeURIComponent(path)}`;
  const response = await fetch(to, {
    headers: { ...(await deviceHeaders(host, "GET", to)), accept: "application/json" },
  });
  if (response.status === 401) throw new SignedOut(host, `${host} refused your sign-in. Run: ${loginCommand(host)}`);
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
export async function surfaceOf(file: string, retried = false): Promise<Surface | undefined> {
  const entry: BoardEntry = { url: file, name: "" };
  const response = await fetch(`${file.replace(/\/+$/, "")}/agent`, { headers: { authorization: `Bearer ${await bearer(entry)}`, accept: "application/json" } });
  if (response.status === 401 && !retried) {
    forgetToken(entry);
    return surfaceOf(file, true);
  }
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`${new URL(file).origin} didn't say how to reach this file (${response.status}).`);
  const body = (await response.json().catch(() => null)) as { surface?: unknown; mcp?: unknown; cli?: unknown; command?: unknown } | null;
  if (body?.surface === "mcp") return { surface: "mcp", mcp: `${file.replace(/\/+$/, "")}/mcp` };
  if (body?.surface === "cli") {
    const cli = endpointOf(body.cli, file, "cli");
    if (!cli) throw new Error(`This file names its commands somewhere other than its own origin: not taken.`);
    const command = typeof body.command === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(body.command) ? body.command : undefined;
    return { surface: "cli", cli, ...(command && { command }) };
  }
  return undefined;
}

/** The hosts whose apps are Alto's own: only theirs take a bare name (`harvest`), so no other app can take one of them. */
const FIRST_PARTY = ["appos.assistant-ui.workers.dev", "alto-os.com", "assistant-ui.com"];

/**
 * The command a file of `app` runs as, by default. One of Alto's own apps (`did:web:<FIRST_PARTY>:apps:harvest`): the
 * last part, `harvest`. Any other app's is qualified, so it never takes an own app's name: a Mint app's by its store
 * (`…:mint:acme:harvest` → acme-harvest), another host's by its first label (`did:web:example.com:apps:draw` →
 * example-draw). Undefined when that isn't a name; `--as` names it then.
 */
export function commandOf(app: string): string | undefined {
  if (!app.startsWith("did:web:")) return undefined;
  const part = (p: string | undefined) => {
    try {
      return decodeURIComponent(p ?? "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
    } catch {
      return "";
    }
  };
  const parts = app.slice("did:web:".length).split(":");
  const host = (() => {
    try {
      return decodeURIComponent(parts[0] ?? "").toLowerCase();
    } catch {
      return "";
    }
  })();
  const last = part(parts.at(-1));
  let name: string;
  if (FIRST_PARTY.includes(host) && parts.length === 3 && parts[1] === "apps") name = last;
  else if (parts.length === 4 && parts[1] === "mint") name = `${part(parts[2])}-${last}`;
  else name = `${part(host.split(".")[0])}-${last}`;
  return /^[a-z][a-z0-9-]{0,31}$/.test(name) ? name : undefined;
}
