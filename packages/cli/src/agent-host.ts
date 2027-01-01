/**
 * `alto agent-host …`: Alto Agent Host from the CLI. A Linux server becomes a host in your Alto, and runs the agents you
 * start there. This is only the way to it: the program itself is not part of the CLI, and never lies in the CLI's own
 * folder, which updates itself and which the agents on this server use.
 *
 *   alto agent-host setup [claude|codex]   gets Alto Agent Host when it isn't here, then runs its setup
 *   alto agent-host <command>              any other command goes to the installed program as it is: update too, which
 *                                          gets the newest release itself and checks it with the keys root keeps
 *
 * Getting it: the Alto site serves the program as one file with every package inside (`/alto-agent-host.tgz`) and which
 * release it is (`/alto-agent-host.json`). It is taken only when a release key this CLI pins signed these exact bytes
 * in a domain of its own (AGENT_HOST_DOMAIN), so neither the site nor its host can put a program of its own here, nor
 * pass a CLI release off as it. Its own installer (install.sh inside the file) then puts it in place: with sudo in
 * /opt/alto-agent-host, by the system's own tools, which check the file's SHA-256 once more as root.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { isLoopback } from "./auth.ts";
import type { Out } from "./host.ts";
import { AGENT_HOST_DOMAIN, RELEASE_KEYS, sha256Of, verifyRelease } from "./release.ts";
import { fileIn } from "./self-update.ts";
import { siteOf } from "./site.ts";
import { fetch } from "./fetch.ts";

const NAME = "alto-agent-host";
/** The command its installer leaves: root's, for everybody, or this user's own. Never looked up on the PATH. */
const ROOTS = `/usr/local/bin/${NAME}`;
const own = () => join(homedir(), ".local/bin", NAME);
const MAX_BYTES = 50 * 1024 * 1024;

/** Set in an agent's shell, where nobody types a password: setup is run in a terminal of the person's own. */
const AGENTS_OWN = ["HARNESS_LAUNCHER_RUNNER_HOME", "CLAUDECODE", "CODEX_THREAD_ID"];

const run = (file: string, args: readonly string[]): number => {
  const { status, error } = spawnSync(file, args, { stdio: "inherit" });
  if (error) throw error;
  return status ?? 1;
};

/** Downloads the release the site serves and verifies it: its bytes, or throws saying why it isn't taken. */
async function verified(site: string): Promise<{ bytes: Uint8Array; version: string }> {
  const url = URL.canParse(site) ? new URL(site) : undefined;
  if (!url || url.username || url.password || !(url.protocol === "https:" || (url.protocol === "http:" && isLoopback(url.href)))) throw new Error(`${site} isn't an https site: nothing is taken from it.`);
  const get = async (path: string) => {
    const response = await fetch(`${site}${path}`, { redirect: "error", signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`${site} answered ${response.status} for ${path}`);
    return response;
  };
  const said = (await (await get(`/${NAME}.json`)).json()) as { name?: unknown; version?: unknown; build?: unknown; signature?: unknown };
  if (said.name !== NAME || typeof said.version !== "string" || !/^\d+\.\d+\.\d+[\w.+-]*$/.test(said.version) || typeof said.build !== "number") throw new Error(`${site} serves no Alto Agent Host.`);
  const bytes = new Uint8Array(await (await get(`/${NAME}.tgz`)).arrayBuffer());
  if (bytes.byteLength > MAX_BYTES) throw new Error(`${site}'s Alto Agent Host is too large.`);
  if (!verifyRelease(bytes, { name: NAME, version: said.version, build: said.build }, said.signature, RELEASE_KEYS, AGENT_HOST_DOMAIN)) throw new Error(`The release signature ${site} serves with Alto Agent Host doesn't verify, so it isn't installed.`);
  // What the signature names is what the file is: the version root's copy is then compared by.
  const inside = (JSON.parse(fileIn(bytes, "package.json")?.toString("utf8") ?? "{}") as { version?: unknown }).version;
  if (inside !== said.version) throw new Error(`${site} served Alto Agent Host ${String(inside).slice(0, 40)}, not the ${said.version} it said.`);
  return { bytes, version: said.version };
}

/** Has the release's own installer put its files in place: root's where this person has sudo, else in a folder of their own. */
function put(bytes: Uint8Array): void {
  const installer = fileIn(bytes, "install.sh");
  if (!installer) throw new Error("The release has no installer.");
  const dir = mkdtempSync(join(tmpdir(), "alto-agent-host-"));
  try {
    writeFileSync(join(dir, "install.sh"), installer, { mode: 0o600 });
    writeFileSync(join(dir, "release.tgz"), bytes, { mode: 0o644 });
    const status = run("/bin/sh", [join(dir, "install.sh"), "--files", "--package", join(dir, "release.tgz"), "--sha256", sha256Of(bytes)]);
    if (status !== 0) throw new Error("Alto Agent Host wasn't installed.");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const AGENT_HOST_HELP = `  alto agent-host setup [claude|codex]
                                  On a Linux server: makes it a host in your Alto, which runs the agents you start there.
                                  Gets Alto Agent Host, signed by Alto's release key, and asks for the rest. Run it in a
                                  terminal of your own.
  alto agent-host <command> …     Any other command goes to the installed program (status, starts, update).`;

export async function agentHostCommand(rest: string[], io: Out): Promise<number> {
  if (process.platform !== "linux") {
    io.err("alto agent-host is for a Linux server. On a Mac, Alto for Mac runs your agents: https://alto-os.com/mac");
    return 2;
  }
  const [command] = rest;
  const installed = () => [ROOTS, own()].find((file) => existsSync(file));
  let link = installed();
  if (!link && command !== "setup") {
    io.err("Alto Agent Host isn't on this server yet: alto agent-host setup");
    return 2;
  }
  if (!link) {
    const agents = AGENTS_OWN.find((key) => process.env[key]);
    if (agents) {
      io.err(`This is an agent's shell (${agents} is set): run alto agent-host setup in a terminal of yours.`);
      return 2;
    }
    const { bytes, version } = await verified(siteOf());
    io.out(`Alto Agent Host ${version}: signed by Alto's release key.`);
    put(bytes);
    link = installed();
    if (!link) throw new Error("Alto Agent Host's command isn't where its installer puts it.");
  }
  return run(link!, rest);
}
