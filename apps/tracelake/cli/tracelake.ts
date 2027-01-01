#!/usr/bin/env node
// tracelake: imports this machine's coding-agent sessions into a Tracelake file (apps/tracelake), raw, byte for byte.
//
//   tracelake login <link>                the Tracelake file to import into (its address, as its page shows it), signed in
//   tracelake import [--since <14d|date>] [--agent claude-code|antigravity-cli] [--machine <name>]
//                                         every session's new bytes; prints what it sent. A file's machine name is
//                                         kept from its first import: under a new one all is sent again
//
// It finds the agents' stores (Claude Code: $CLAUDE_CONFIG_DIR/projects or ~/.claude/projects; Antigravity CLI:
// ~/.gemini/antigravity-cli), groups their files into sessions as @assistant-ui/trajectory's converters do, newest activity first
// (--since: only sessions active since then), and for each file asks what the Tracelake file holds of it. A file that
// grew from what is held (the same last 4 KB at the held length) sends only the bytes past it; one that changed
// otherwise is sent again whole. A file that isn't a log (a SQLite store, rewritten in place) is sent again whole
// whenever its bytes aren't the ones this machine last sent (~/.cache/tracelake/sent.json). The bytes go as zstd frames of up to 8 MB, each one
// request under Alto's 1 MB cap, cut at line ends where the file is a log (a line is cut only when it alone doesn't
// fit in a frame), and only up to its last complete line, so a line the agent is still writing waits for the next run. The file refuses a frame at any offset but the end of
// what it holds, so a run that stopped partway resumes where it stopped, and running it again sends nothing new: it
// is safe to run on a schedule; a session deleted on the page is skipped. It parses nothing: converting is the app's
// (@assistant-ui/trajectory), so a converter fix needs no reimport. Antigravity's files are skipped while the conversation is
// active (changed in the last 2 minutes).
//
// The sign-in is for this one file wherever its host offers that (the Alto cloud: file-grant.ts
// and workers/cloud/identity/oauth/oauth.ts): `tracelake login <address>` asks for the file's /api, prints the link and the
// code to approve, and waits; the person approves on Alto's page from any device. Nothing else of theirs is reached:
// no other file, and in this one only its /api. So an agent can sign in for its owner with no terminal and no browser.
// It is kept in ~/.config/alto/files/, and the file is in ~/.config/tracelake/config.json ({ file, grant: "file" }:
// the resource, `<address>/api`). On another host (a personal one), it is the Alto CLI's sign-in
// (packages/cli/src/auth.ts): a device login with the host for this app, and an app token for the file at its
// CLI URL ({ file }). Either way only `tracelake login` starts a sign-in; `tracelake import` never waits on a person.
// The routes are the LiveWorker's (backend/src/index.ts).
//
// Built into one file with `pnpm exec vite build -c apps/tracelake/cli/vite.config.ts`: dist/tracelake.mjs, which runs from anywhere. The app
// publishes it beside its DID document (manifest alto.cli, scripts/app-publish.mjs), and its page shows the one line
// that installs it and signs in (alto.cliLine).
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import { agentFiles } from "@assistant-ui/trajectory/convert";
import { SignedOut, auth, hostOf, signIn, signInAt, userName } from "../../../packages/cli/src/auth.ts";
import { readJson, writeJson } from "../../../packages/cli/src/config.ts";
import { localDay } from "../../../packages/cli/src/local-day.ts";
import { shellWord } from "../../../packages/cli/src/shell.ts";
import { lookupFile } from "../../../packages/cli/src/surface.ts";
import { count } from "../shared/words.ts";
import { FileSignedOut, fileHost, signInToFile, signedInToFile } from "./file-grant.ts";
import { keepWholes, readWholes } from "./frames.ts";
import { find, stores } from "./local-stores.ts";
import { NameRefused, importAll, mb, remoteAt, remoteOfFile, type Report } from "./sync.ts";

const USAGE = `usage:
  tracelake login <address>   sign in to a Tracelake file (Tracelake's page shows the command)
  tracelake import [options]  send this machine's new session data, newest first
    --since <14d|12h|date>    only sessions active since then
    --agent <name>            claude-code or antigravity-cli (default: both)
    --machine <name>          import under this machine name (default: the one kept from an earlier import, else the hostname)`;

/**
 * The file tracelake imports into, as login keeps it, and the names imports go under: each file's in `machines` ("" once
 * it refused one), and in `machine` the first kept here, for a file with none (a renamed or moved file has none).
 */
const configFile = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "tracelake", "config.json");
type Config = { file?: unknown; grant?: unknown; machine?: unknown; machines?: Record<string, unknown> };
const readConfig = () => readJson<Config | null>(configFile(), {}) ?? {};

function die(message: string, code = 1): never {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

const signInFirst = (url: string) => `Not signed in to this Tracelake file. Sign in again: tracelake login ${shellWord(url)}`;

/** A file's address on its host: a path of a handle and a name at least, outside /api/ and the page's /a/ and /apps/. */
const addressIn = (url: URL) => {
  const parts = url.pathname.split("/").filter(Boolean);
  return parts.length >= 2 && !["api", "a", "apps"].includes(parts[0]!) && !url.search && !url.hash ? `${url.origin}/${parts.join("/")}` : undefined;
};

/** `--since 14d` (days or hours ago) or a date (its start on this machine's clock): the time in ms. */
function sinceOf(text: string): number {
  const m = /^(\d+)([dh])$/.exec(text);
  if (m) return Date.now() - Number(m[1]) * (m[2] === "d" ? 86_400_000 : 3_600_000);
  const t = localDay(text) ?? Date.parse(text);
  if (!Number.isFinite(t)) die(`--since is like 14d, 12h or 2026-11-20, not ${JSON.stringify(text)}.`, 2);
  return t;
}

/** `tracelake login <link>`: the file at the link, signed in to as the Alto CLI signs in, saved as the one to import into. */
async function login(raw: string) {
  if (!URL.canParse(raw)) die("That isn't a link: tracelake login <the file's address> (Tracelake's page shows the whole command).", 2);
  const say = (line: string) => process.stdout.write(`${line}\n`);
  const url = new URL(raw);
  // Alto's tab link (/apps/<id>) names the file only in that browser.
  if (/^\/apps\/[^/]+\/?$/.test(url.pathname)) die("That is Alto's link to an open tab, which only your browser knows. Copy the command from Tracelake's page instead: it names the file by its address.", 2);
  const address = addressIn(url);
  if (address && (await fileHost(address))) return loginToFile(address, say);
  const signingIn = async <T>(at: string, work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof SignedOut)) throw error;
      // The host's own sign-in: its link and code, then it waits, at a terminal or not (an agent asks its owner).
      await signIn(at, say);
      return work();
    }
  };
  let found: { url: string };
  try {
    found = await signingIn(hostOf(raw), () => lookupFile(raw));
  } catch (error) {
    die(error instanceof Error ? error.message : String(error), error instanceof SignedOut ? 1 : 2);
  }
  const remote = remoteAt(found.url);
  await signingIn(signInAt(found.url), () => remote.held(machineName())).catch((error: unknown) => die(`That file didn't answer as a Tracelake: ${error instanceof Error ? error.message : String(error)}`));
  writeJson(configFile(), { ...readConfig(), file: found.url, grant: undefined });
  const user = await (await auth(found.url)).whoami();
  say(`Signed in${user ? ` as ${userName(user)}` : ""}: tracelake imports into ${found.url}.`);
}

/**
 * `tracelake login <address>` on a host that signs a CLI in to one file (the Alto cloud): the device grant for the
 * file's /api (file-grant.ts), unless this machine holds one that still works; then the file is checked as a Tracelake
 * and kept as the one to import into.
 */
async function loginToFile(address: string, say: (line: string) => void) {
  const resource = `${address}/api`;
  const remote = remoteOfFile(resource);
  const works = signedInToFile(resource) && (await remote.held(machineName()).then(() => true, () => false));
  if (!works) {
    try {
      await signInToFile(resource, { name: "tracelake", say });
    } catch (error) {
      die(error instanceof Error ? error.message : String(error));
    }
  }
  await remote.held(machineName()).catch((error: unknown) => die(`That file didn't answer as a Tracelake: ${error instanceof Error ? error.message : String(error)}`));
  writeJson(configFile(), { ...readConfig(), file: resource, grant: "file" });
  say(`Signed in to this file only: tracelake imports into ${address}. Run: tracelake import`);
}

// The file takes a name only if it starts with a letter or digit (backend/src/store.ts MACHINE).
const machineName = () => hostname().split(".")[0]!.replace(/[^A-Za-z0-9._-]/g, "-").replace(/^[._-]+/, "").slice(0, 64) || "machine";

/** Keeps `file`'s name ("": refused) and `machine`, in the config as it is now: a login may have changed it since this run read it. */
function keepMachine(file: string, name: string, machine: unknown) {
  try {
    const config = readConfig();
    writeJson(configFile(), { ...config, machine, machines: { ...config.machines, [file]: name } });
  } catch {
    // A config that can't be written: the hostname again next time.
  }
}

async function run(flags: Record<string, string>) {
  const { file, grant, machine: first, machines } = readConfig();
  if (typeof file !== "string" || !file) die("tracelake needs the file to import into first: tracelake login <its address> (Tracelake's page shows the command).");
  const own = grant === "file";
  const again = own ? file.replace(/\/api$/, "") : file;
  const saved = machines?.[file] ?? first;
  const kept = typeof saved === "string" && saved;
  // A --machine, even an empty one, is for this run only: the saved name stays as it is.
  const given = flags.machine !== undefined;
  const machine = flags.machine ?? (kept || machineName());
  const agents = flags.agent ? [flags.agent] : Object.keys(agentFiles);
  for (const a of agents) if (!Object.hasOwn(agentFiles, a)) die(`--agent is one of ${Object.keys(agentFiles).join(", ")}.`, 2);
  const local = stores().filter((s) => agents.includes(s.agent)).flatMap(find);
  const started = Date.now();
  const say = (line: string) => process.stdout.write(`${line}\n`);
  const remote = own ? remoteOfFile(file) : remoteAt(file);
  const place = `${file}\n${machine}`;
  const wholes = readWholes(place);
  let report: Report;
  try {
    // Kept before anything is sent, so a run that stops partway resumes under the same name.
    report = await importAll(remote, local, { machine, ...(flags.since && { since: sinceOf(flags.since) }), say, wholes, sending: () => given || kept || keepMachine(file, machine, first || machine) });
  } catch (error) {
    keepWholes(place, wholes);
    if (error instanceof NameRefused && !given) keepMachine(file, "", first);
    if (error instanceof SignedOut || error instanceof FileSignedOut) die(signInFirst(again));
    die(`Import stopped (run it again to resume): ${error instanceof Error ? error.message : String(error)}`);
  }
  keepWholes(place, wholes);
  const { stored, blobs } = await remote.held(machine);
  say(
    `${count(report.sessions, "session")}, ${count(report.files, "file")} on ${machine}: ${report.changed} had new bytes, ${mb(report.raw)} raw sent as ${mb(report.sent)} in ${count(report.frames, "frame")}, ${Math.round((Date.now() - started) / 1000)} s.` +
      `${report.skipped ? ` ${count(report.skipped, "file")} of active Antigravity conversations wait for the next run.` : ""} The Tracelake file holds ${mb(stored)} in ${count(blobs, "file")}.`,
  );
  if (report.full) {
    const left = report.left ? ` About ${mb(report.left)} raw (roughly ${mb(report.left / 5)} stored) is still to send.` : "";
    die(`Stopped: ${report.full}${left} It stays on this machine; the file's owner can give the file more room on its page in Alto (Make room), and the next run goes on from here.`);
  }
}

async function main(argv: string[]) {
  const words: string[] = [];
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "-h" || a === "--help" || a === "help") return void process.stdout.write(`${USAGE}\n`);
    const [flag, inline] = a.startsWith("--") ? a.slice(2).split(/=(.*)/s) : [];
    if (flag && ["since", "agent", "machine"].includes(flag)) flags[flag] = inline ?? argv[++i] ?? die(USAGE, 2);
    else if (a.startsWith("--")) die(`tracelake doesn't take ${a}.\n${USAGE}`, 2);
    else words.push(a);
  }
  if (words[0] === "login" && words.length === 2 && !Object.keys(flags).length) return login(words[1]!);
  if (words[0] === "import" && words.length === 1) return run(flags);
  die(USAGE, 2);
}

process.stdout.on("error", (e: NodeJS.ErrnoException) => process.exit(e.code === "EPIPE" || e.code === "ENOTCONN" ? 0 : 1));
await main(process.argv.slice(2));
