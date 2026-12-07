// A workspace from the page that embeds the app (README, "VS Code"): framed by a site rather than appOS, the app posts
// { type: "vscode:ready" } to its parent, which answers { type: "vscode:seed", version: 1, name, files, open?, run? }.
// The files go into the workspace `name` on this device, replacing what's there only when the seed changed since it was
// last written there, so a reader's edits to the same seed survive their next visit. `run` then starts the seed's
// extension as F5 does and runs one of its commands there.
import { seedOf, writeSeed } from "./store";

export interface Seed {
  name: string;
  /** Paths relative to the workspace, "/"-separated. */
  files: Map<string, Uint8Array>;
  /** Files to open, the first focused. */
  open: string[];
  /** A command the seed's extension contributes, to run in an Extension Development Host started as F5 does. */
  run?: string;
}

/** Big enough for a docs example with assets, small enough that a page can't fill the origin's storage by accident. */
const MAX_FILES = 5_000;
const MAX_BYTES = 32 * 2 ** 20;
const MAX_NAME = 128;
const MAX_PATH = 1_024;

const CONTROL = /[\u0000-\u001f\u007f]/;

/** A name for one folder: no separators, no control characters, not "." or "..". */
const isSegment = (s: string) => s !== "" && s !== "." && s !== ".." && !s.includes("/") && !s.includes("\\") && !CONTROL.test(s);

/** The seed in a vscode:seed message, { error } for one that doesn't check out, null for any other message. */
export function readSeed(data: unknown): Seed | { error: string } | null {
  if (typeof data !== "object" || data === null || (data as { type?: unknown }).type !== "vscode:seed") return null;
  const { version, name, files, open = [], run } = data as { version?: unknown; name?: unknown; files?: unknown; open?: unknown; run?: unknown };
  if (version !== 1) return { error: `Seed version ${String(version)} isn't supported; send version 1.` };
  if (typeof name !== "string" || name.length > MAX_NAME || !isSegment(name)) return { error: "The seed's name must be a folder name (no slashes), up to 128 characters." };
  if (typeof files !== "object" || files === null || Object.getPrototypeOf(files) !== Object.prototype) return { error: "The seed's files must be an object of paths to contents." };
  const entries = Object.entries(files as Record<string, unknown>);
  if (entries.length > MAX_FILES) return { error: `A seed has at most ${MAX_FILES} files.` };
  const encoder = new TextEncoder();
  const out = new Map<string, Uint8Array>();
  let bytes = 0;
  for (const [path, content] of entries) {
    if (path.length > MAX_PATH || !path.split("/").every(isSegment)) return { error: `"${path.slice(0, 100)}" isn't a relative path ("src/index.ts").` };
    const data = typeof content === "string" ? encoder.encode(content) : content instanceof Uint8Array ? content : undefined;
    if (!data) return { error: `${path}: a file's content is a string or a Uint8Array.` };
    bytes += data.byteLength;
    out.set(path, data);
  }
  if (bytes > MAX_BYTES) return { error: `A seed holds at most ${MAX_BYTES / 2 ** 20} MiB.` };
  for (const path of out.keys()) {
    for (let at = path.indexOf("/"); at >= 0; at = path.indexOf("/", at + 1)) {
      if (out.has(path.slice(0, at))) return { error: `${path.slice(0, at)} is a file and a folder.` };
    }
  }
  if (!Array.isArray(open) || !open.every((p) => typeof p === "string" && out.has(p))) return { error: "open lists paths from files." };
  if (run === undefined) return { name, files: out, open };
  // Only the seed's own extension's commands: the page picks what runs in the dev host, not any workbench command.
  if (typeof run !== "string" || !contributedCommands(out.get("package.json")).includes(run)) return { error: "run names a command the seed's package.json contributes." };
  return { name, files: out, open, run };
}

/** The commands a package.json contributes (contributes.commands[].command), none for anything else. */
function contributedCommands(manifest: Uint8Array | undefined): string[] {
  try {
    const { contributes } = JSON.parse(new TextDecoder().decode(manifest)) as { contributes?: { commands?: { command?: unknown }[] } };
    return (contributes?.commands ?? []).flatMap(({ command }) => (typeof command === "string" ? [command] : []));
  } catch {
    return [];
  }
}

/** SHA-256 of the seed's files, hex: each path with its length and bytes, in path order. */
export async function seedHash(files: Map<string, Uint8Array>): Promise<string> {
  const encoder = new TextEncoder();
  const parts = [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).flatMap(([path, data]) => [encoder.encode(`${path}\0${data.byteLength}\0`), data]);
  const all = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.byteLength;
  }
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", all));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Writes the seed into its workspace, unless that workspace already holds this same seed (maybe edited since). */
export async function applySeed(db: IDBDatabase, seed: Seed): Promise<"written" | "kept"> {
  const hash = await seedHash(seed.files);
  if ((await seedOf(db, seed.name)) === hash) return "kept";
  await writeSeed(db, seed.name, seed.files, hash);
  return "written";
}

/** What the embedded editor does with the workspace it's given (main.ts). */
export interface EmbedHost {
  /** Opens the workbench on the workspace folder, with `open` (paths in it) open. */
  start(folder: string, open?: string[]): Promise<void>;
  /** Once the workspace is open: starts debugging as F5 does and runs `command` in the Extension Development Host. */
  run(command: string): Promise<void>;
  /** Loads this page again without ?folder=, so it opens the seed's workspace. */
  reopen(): void;
  post(message: { type: string; message?: string }): void;
}

/**
 * The embed's handshake: posts vscode:ready and opens the workspace of the seed the parent answers with. On `folder`
 * (File > Open Recent reloads the page with ?folder=), that folder opens at once instead, and a seed applies only when
 * it's new to this device: it's written and the page reopens on it. The parent's seed is the same on every load.
 */
export async function serveEmbed(db: IDBDatabase, folder: string | null, host: EmbedHost): Promise<void> {
  let started = false;
  window.addEventListener("message", async (event) => {
    if (event.source !== window.parent) return;
    const seed = readSeed(event.data);
    if (!seed) return;
    if ("error" in seed) return host.post({ type: "vscode:seed-failed", message: seed.error });
    if (started) return host.post({ type: "vscode:seed-failed", message: "This editor has its workspace already. Reload the frame to send another." });
    started = true;
    try {
      const result = await applySeed(db, seed);
      console.info(`[vscode] seed "${seed.name}": ${result}`);
      if (folder && result === "written") return host.reopen();
      if (!folder) await host.start(seed.name, seed.open);
      host.post({ type: "vscode:seeded" });
      if (seed.run) await host.run(seed.run);
    } catch (error) {
      console.error("[vscode] seed failed", error);
      host.post({ type: "vscode:seed-failed", message: error instanceof Error ? error.message : String(error) });
    }
  });
  host.post({ type: "vscode:ready" });
  if (folder) await host.start(folder);
}
