#!/usr/bin/env node
// altod init | start | passwd | devices | revoke: an Alto host on this machine. See README.md.
import { randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { listenFetch } from "@assistant-ui/pinboard/node";
import { SandboxError } from "@assistant-ui/pinboard/sandbox";
import { ALTOD, altodCommand } from "./commands.ts";
import { MIN_PASSWORD, hashPassword } from "./password.ts";
import { DEFAULT_STORAGE_MB, checkBoxes, type BoxLimits } from "./files.ts";
import { closeAfterFailure, createAltod, DEFAULT_LIMITS, printable } from "./server.ts";
import { checkPlace, databaseExists, openStore, storePath, waitForCreation } from "./store.ts";
import { cleanText } from "../../../workers/dashboard/src/lib/shown-name.ts";

const PORT_USAGE = "--port must be an integer from 1 to 65535. Use decimal digits only.";
const LISTEN_USAGE = "--listen cannot be blank. Omit it to use the default (127.0.0.1).";

const USAGE = `altod: an Alto host on this machine; each live file runs walled off in a box of its own.
Run it as: ${ALTOD} <command>

  init [--name <your name>] [--password-stdin] [--data <dir>]
      Makes this host's owner, and asks for the password that approves Alto on it.
      With --password-stdin, also pass --name.
  start [--port 8787] [--listen 127.0.0.1] [--origin <url>] [--data <dir>]
        [--always-on] [--local-network] [--box-memory-mb ${DEFAULT_LIMITS.memoryMb}] [--call-ms ${DEFAULT_LIMITS.callMs}] [--max-boxes 32]
        [--storage-mb ${DEFAULT_STORAGE_MB}]
      Serves the host. ${PORT_USAGE}
      ${LISTEN_USAGE}
      --box-memory-mb and --call-ms are each box's limits; start refuses ones Pinboard's sandbox can't use.
      --max-boxes limits how many files run at once.
      --storage-mb limits each file's database on disk.
      --origin is the address Alto reaches it at, https on port 443 with no port in it
      (https://home-server.example.ts.net). The default is http://localhost:<port>, or http://localhost
      on port 80, which Alto on this machine can use.
  passwd [--password-stdin] [--data <dir>]
      Changes the password, and signs every Alto shell and every agent out of this host.
  devices [--data <dir>]
      Lists the Alto shells and the agents signed in to this host.
  revoke <device> [--data <dir>]
      Signs one of them out: <device> is its id from the devices command.

  --password-stdin reads a single line for init or passwd. It keeps spaces and removes
  one optional final LF or CRLF.
  --data defaults to ~/Library/Application Support/altod on macOS, and $XDG_DATA_HOME/altod
  (~/.local/share/altod) on Linux. When both altod and apposd folders exist, a database
  in altod takes precedence. If only apposd has one, altod uses it in place.
  Use a private folder you own (mode 0700).`;

/** How long a stop gives running answers to finish, and the most it takes in all (launchd kills a stopping agent after 20 s). */
const STOP_GRACE_MS = 5_000;
const STOP_MS = 8_000;

class Usage extends Error {}
/** Ctrl-C or Ctrl-D at a question: every question comes before anything is changed. */
class Stopped extends Error {}

function alreadyOwned(name: string, data: string | undefined) {
  return new Usage(
    `This host already has an owner (${name}). To change the password: ${altodCommand("passwd", data)}`,
  );
}

/** How much of a sign-in's hash names it in altod devices: enough to tell any two apart. */
const DEVICE_ID = 12;

function checkDataLink(folder: string) {
  const target = statSync(folder, { throwIfNoEntry: false });
  // A trailing / or /. makes even lstat follow the link.
  const link = folder.replace(/(?:\/\.?)+$/, "");
  if (!target && lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(
      `The link ${JSON.stringify(folder)} points to a missing folder. Restore its target or pass --data to use another folder.`,
    );
  }
  return target;
}

/**
 * XDG ignores a relative XDG_DATA_HOME on Linux. One data folder per host, used in place and never renamed: altod's,
 * else an older host's apposd folder where it has a database. An empty altod folder mustn't hide that host.
 */
const defaultData = () => {
  const xdg = process.env.XDG_DATA_HOME;
  const base = process.platform === "darwin" ? join(homedir(), "Library", "Application Support") : xdg && isAbsolute(xdg) ? xdg : join(homedir(), ".local", "share");
  const dir = join(base, "altod");
  const old = join(base, OLD_DATA_NAME);
  const hasDatabase = (folder: string) => ["apposd.sqlite", "altod.sqlite"].some((name) => databaseExists(join(folder, name)));
  if (hasDatabase(dir)) return dir;
  checkDataLink(dir);
  return checkDataLink(old)?.isDirectory() && hasDatabase(old) ? old : dir;
};
/** The data folder's name before the rename to altod (Dec 2026). */
const OLD_DATA_NAME = "apposd";

async function main(argv: string[]): Promise<number> {
  const command = argv[0];
  const args = argv.slice(1);
  // Ids are base64url, so one can start with "-". revoke's goes after a "--", where parseArgs doesn't read it as options.
  const isId = (arg: string, i: number) => arg.length >= DEVICE_ID && /^-[\w-]+$/.test(arg) && args[i - 1] !== "--data";
  const ids = command === "revoke" && !args.includes("--") ? args.filter(isId) : [];
  const { values, positionals } = parseArgs({
    args: ids.length ? [...args.filter((arg) => !ids.includes(arg)), "--", ...ids] : args,
    options: {
      data: { type: "string" },
      name: { type: "string" },
      "password-stdin": { type: "boolean" },
      port: { type: "string", default: "8787" },
      listen: { type: "string" },
      origin: { type: "string" },
      "always-on": { type: "boolean" },
      "local-network": { type: "boolean" },
      "box-memory-mb": { type: "string" },
      "call-ms": { type: "string" },
      "max-boxes": { type: "string" },
      "storage-mb": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
    strict: true,
    allowPositionals: command === "revoke",
  });
  if (values.help || !command || command === "help" || command === "--help" || command === "-h") {
    console.log(USAGE);
    return command ? 0 : 2;
  }
  // Unknown commands are refused before any host data is looked at.
  const deviceCommand = command === "devices" || command === "revoke";
  const passwordCommand = command === "init" || command === "passwd";
  if (!deviceCommand && !passwordCommand && command !== "start")
    throw new Usage(`Unknown command ${JSON.stringify(command)}.\n\n${USAGE}`);
  if (values.data === "")
    throw new Usage("Pass a non-empty path to --data or omit it to use the default folder.");
  const port = Number(values.port);
  if (command === "start" && (!/^\d+$/.test(values.port) || port < 1 || port > 65535))
    throw new Usage(PORT_USAGE);
  if (command === "start" && values.listen?.trim() === "") throw new Usage(LISTEN_USAGE);
  const dataDir = values.data ?? defaultData();
  const db = storePath(dataDir);
  if (values.data !== undefined) checkDataLink(values.data);
  const noOwner = new Usage(
    `This host has no owner yet. Run: ${altodCommand("init", values.data)}`,
  );
  // Only init makes a host: the commands for its owner leave a machine without one as they found it.
  const hasDatabase = databaseExists(db);
  if (!hasDatabase) {
    if (command !== "init") throw noOwner;
    if (lstatSync(dataDir, { throwIfNoEntry: false })) checkPlace(db);
  }

  if (deviceCommand) {
    const store = openStore(db, noOwner);
    try {
      if (!store.owner()) throw noOwner;
      const devices = [
        ...store.tokens().map((d) => ({ id: d.hash, what: printable(d.clientId), at: d.created, used: d.used, end: () => store.revokeToken(d.hash) })),
        // An agent's name is the owner's word for it, and the device's is its own.
        ...store.logins(Date.now()).map((l) => ({ id: l.id, what: printable(`agent ${l.agent} for ${l.app}${l.device ? `, on "${l.device}"` : ""}`), at: l.at, used: l.used, end: () => store.endLogin(l.id) })),
      ];
      if (command === "devices") {
        if (devices.length === 0) console.log("No Alto shell or agent is signed in to this host.");
        const day = (t: number) => new Date(t).toISOString().slice(0, 16).replace("T", " ");
        for (const d of devices)
          console.log(`${d.id.slice(0, DEVICE_ID)}  ${d.what}  signed in ${day(d.at)}${d.used ? `, last used ${day(d.used)}` : ""}`);
        return 0;
      }
      const id = positionals[0] ?? "";
      if (positionals.length !== 1 || id.length < DEVICE_ID) throw new Usage(`Name one device by its id: ${altodCommand("revoke <device>", values.data)}\nTo list the ids: ${altodCommand("devices", values.data)}`);
      const match = devices.filter((d) => d.id.startsWith(id));
      if (match.length !== 1) {
        console.error(`altod: no signed-in device has the id ${id}. To list the ids: ${altodCommand("devices", values.data)}`);
        return 1;
      }
      match[0]!.end();
      console.log(`altod: ${match[0]!.what} (${id}) is signed out of this host.`);
      return 0;
    } finally {
      store.close();
    }
  } else if (passwordCommand) {
    const fromStdin = values["password-stdin"] === true;
    const cleanName = (value: string | undefined) => cleanText(value, 100) ?? "";
    let name = command === "init" ? cleanName(values.name) : "";
    if (command === "init" && fromStdin && !name)
      throw new Usage("Pass --name with at least one visible character for init --password-stdin.");

    // Check for an owner before asking for input. Even an empty new database would hide an older host.
    if (command === "init" && hasDatabase) await waitForCreation(db);
    let store = hasDatabase ? openStore(db, noOwner) : undefined;
    try {
      const existing = store?.owner();
      if (command === "init" && existing) throw alreadyOwned(existing.name, values.data);
      if (command === "passwd" && !existing) throw noOwner;
      const password = await readPassword(fromStdin);
      const hash = await hashPassword(password);
      if (command === "init" && !name) {
        name = cleanName(await ask("Your name, as Alto shows this host's account: "));
        if (!name) throw new Usage(`Give a name: ${altodCommand('init --name "Your Name"', values.data)}`);
      }
      if (!store) {
        // An older host may have come back while we waited for input.
        const setupDir = values.data ?? defaultData();
        const setupDb = storePath(setupDir);
        if (databaseExists(setupDb)) {
          await waitForCreation(setupDb);
          store = openStore(setupDb, noOwner);
        } else {
          mkdirSync(setupDir, { recursive: true, mode: 0o700 });
          store = openStore(setupDb);
        }
      }
      if (command === "init") {
        const created = store.createOwner({
          id: `u_${randomBytes(12).toString("base64url")}`,
          name,
          password: hash,
        });
        if (!created) throw alreadyOwned(store.owner()!.name, values.data);
        console.log(
          `altod: ${name} owns this host. Start it with: ${altodCommand("start", values.data)}`,
        );
      } else {
        store.changePassword({ ...existing!, password: hash });
        console.log("altod: the password changed, and every Alto shell, every agent and every sign-in on this host's pages was signed out.");
      }
    } finally {
      store?.close();
    }
    return 0;
  } else {
    const origin = values.origin ?? (port === 80 ? "http://localhost" : `http://localhost:${port}`);
    const callMs = Number(values["call-ms"] ?? DEFAULT_LIMITS.callMs);
    const memoryMb = Number(values["box-memory-mb"] ?? DEFAULT_LIMITS.memoryMb);
    const maxBoxes = int(values["max-boxes"], "--max-boxes", 32);
    const storageMb = int(values["storage-mb"], "--storage-mb", DEFAULT_STORAGE_MB);
    const host = await createAltod({
      dataDir,
      origin,
      alwaysOn: values["always-on"] === true,
      localNetwork: values["local-network"] === true,
      limits: { memoryMb, callMs },
      checkBoxes: checkBoxesForStart,
      maxBoxes,
      storageBytes: storageMb * 1024 * 1024,
    });
    const server = await listenFetch(
      { fetch: host.fetch },
      { port, host: values.listen ?? "127.0.0.1", log: host.log },
    ).catch(async (e: unknown) => {
      await closeAfterFailure(() => host.close());
      throw e;
    });
    host.start();
    console.error(`[altod] listening on ${values.listen ?? "127.0.0.1"}:${server.port}, data in ${dataDir}`);
    // The shell checks that the host names itself by the address typed, so only this one adds it.
    console.error(`[altod] Add it in Alto (Manage accounts → Add account → Custom) as: ${host.origin}`);
    let closing = false;
    const close = async () => {
      if (closing) return;
      closing = true;
      console.error("[altod] stopping: every box ends, every file stays.");
      // Past this, altod ends as in a crash, which every file survives; a box ends with it.
      setTimeout(() => {
        console.error("[altod] stopped before everything had ended; what was cut off is as after a crash.");
        process.exit(0);
      }, STOP_MS);
      // A call still in its box after its grace ends when host.close() stops the box, so don't wait for its handler.
      const grace = Math.min(callMs, STOP_GRACE_MS);
      await Promise.race([server.close(grace), new Promise((r) => setTimeout(r, grace + 500))]);
      await host.close();
      process.exit(0);
    };
    process.on("SIGINT", close);
    process.on("SIGTERM", close);
    return await new Promise<number>(() => {});
  }
}

async function checkBoxesForStart(limits: BoxLimits) {
  try {
    await checkBoxes(limits);
  } catch (e) {
    // The check box's other options are fixed, so a refusal of its options is a refusal of the limits.
    if (e instanceof SandboxError && e.code === "invalid-options")
      throw new Usage(
        `the box limits can't be used, so the host won't start (--box-memory-mb sets limits.memoryMb, --call-ms limits.callMs): ${e.message.replace(/^createSandbox: /, "")}`,
      );
    const linux =
      process.platform === "linux"
        ? `\nOn Linux, see README.md's "Run it on Linux" for bubblewrap and AppArmor.`
        : "";
    throw new Error(
      `an empty box couldn't run on this machine with --box-memory-mb ${limits.memoryMb} and --call-ms ${limits.callMs}, so the host won't start: ${e instanceof Error ? e.message : String(e)}${linux}`,
      { cause: e },
    );
  }
}

function int(raw: string | undefined, flag: string, fallback: number): number {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new Usage(`${flag} takes a positive whole number, not ${raw}.`);
  return n;
}

async function readPassword(fromStdin: boolean): Promise<string> {
  if (fromStdin) {
    const chunks: Buffer[] = [];
    for await (const c of process.stdin) chunks.push(c as Buffer);
    const password = Buffer.concat(chunks)
      .toString("utf8")
      .replace(/\r?\n$/, "");
    if (/[\r\n]/.test(password))
      throw new Usage("Pass a single line to --password-stdin, optionally ending in LF or CRLF.");
    if (password.length < MIN_PASSWORD) throw new Usage(`A password is at least ${MIN_PASSWORD} characters.`);
    return password;
  }
  if (!process.stdin.isTTY) throw new Usage("No terminal to ask for a password on: pass --password-stdin and pipe it in.");
  const first = await ask("Password that approves Alto here: ", true);
  if (first.length < MIN_PASSWORD) throw new Usage(`A password is at least ${MIN_PASSWORD} characters.`);
  const again = await ask("The same password again: ", true);
  if (first !== again) throw new Usage("The passwords differ.");
  return first;
}

function ask(question: string, hidden = false): Promise<string> {
  return new Promise((resolve, reject) => {
    const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: true });
    if (hidden) {
      // Echo nothing of what's typed after the question.
      const out = rl as unknown as { _writeToOutput: (s: string) => void };
      out._writeToOutput = (s) => {
        if (s.includes(question)) process.stderr.write(question);
      };
    }
    // Ctrl-C and Ctrl-D close the prompt without calling its answer callback.
    rl.once("close", () => reject(new Stopped()));
    rl.question(question, (answer) => {
      resolve(answer);
      rl.close();
      if (hidden) process.stderr.write("\n");
    });
  });
}

process.exitCode = await main(process.argv.slice(2)).catch((e: unknown) => {
  if (e instanceof Stopped) {
    console.error("\naltod: stopped, nothing changed.");
    return 130;
  }
  console.error(`altod: ${e instanceof Error ? e.message : String(e)}`);
  const usage =
    e instanceof Usage ||
    (e instanceof TypeError && "code" in e && String(e.code).startsWith("ERR_PARSE_ARGS"));
  return usage ? 2 : 1;
});
