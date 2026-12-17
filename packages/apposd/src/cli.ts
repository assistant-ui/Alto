#!/usr/bin/env node
// apposd init | start | passwd | devices | revoke: an appOS host on this machine. See README.md.
import { randomBytes } from "node:crypto";
import { mkdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { listenFetch } from "@assistant-ui/pinboard/node";
import { MIN_PASSWORD, hashPassword } from "./password.ts";
import { checkBoxes } from "./files.ts";
import { createApposd, DEFAULT_LIMITS } from "./server.ts";
import { openStore } from "./store.ts";

const USAGE = `apposd: an appOS host on this machine; each live file runs walled off in a box of its own.

  apposd init [--name <your name>] [--data <dir>]
      Makes this host's owner, and asks for the password that approves appOS on it.
      For scripts, pass --name and read the password from stdin with --password-stdin.
  apposd start [--port 8787] [--listen 127.0.0.1] [--origin <url>] [--data <dir>]
               [--always-on] [--local-network] [--box-memory-mb 256] [--call-ms 10000] [--max-boxes 32]
      Serves the host. --origin is the address appOS reaches it at, https on port 443 with no port in it
      (https://home-server.example.ts.net). The default is http://localhost:<port>, or http://localhost
      on port 80, which appOS on this machine can use.
  apposd passwd [--data <dir>]
      Changes the password, and signs every appOS shell out of this host.
  apposd devices [--data <dir>]
      Lists the appOS shells signed in to this host.
  apposd revoke <device> [--data <dir>]
      Signs one of them out: <device> is its id from apposd devices.

  --data defaults to ~/Library/Application Support/apposd on macOS, and $XDG_DATA_HOME/apposd
  (~/.local/share/apposd) on Linux.`;

class Usage extends Error {}

/** How much of a sign-in's hash names it in apposd devices: enough to tell any two apart. */
const DEVICE_ID = 12;

/** The platform's own folder for an app's data: XDG's on Linux, which ignores a relative XDG_DATA_HOME. */
const defaultData = () => {
  if (process.platform === "darwin") return join(homedir(), "Library", "Application Support", "apposd");
  const xdg = process.env.XDG_DATA_HOME;
  return join(xdg && isAbsolute(xdg) ? xdg : join(homedir(), ".local", "share"), "apposd");
};

async function main(argv: string[]): Promise<number> {
  const command = argv[0];
  const { values, positionals } = parseArgs({
    args: argv.slice(1),
    options: {
      data: { type: "string" },
      name: { type: "string" },
      "password-stdin": { type: "boolean" },
      port: { type: "string" },
      listen: { type: "string" },
      origin: { type: "string" },
      "always-on": { type: "boolean" },
      "local-network": { type: "boolean" },
      "box-memory-mb": { type: "string" },
      "call-ms": { type: "string" },
      "max-boxes": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
    strict: true,
    allowPositionals: command === "revoke",
  });
  if (values.help || !command || command === "help" || command === "--help" || command === "-h") {
    console.log(USAGE);
    return command ? 0 : 2;
  }
  const dataDir = values.data ?? defaultData();
  const db = join(dataDir, "apposd.sqlite");
  const noOwner = `This host has no owner yet. Run: apposd init${values.data ? ` --data ${dataDir}` : ""}`;
  // Only init makes a host: the commands for its owner leave a machine without one as they found it.
  if (["start", "passwd", "devices", "revoke"].includes(command) && !statSync(db, { throwIfNoEntry: false })) throw new Usage(noOwner);

  if (command === "devices" || command === "revoke") {
    const store = openStore(db);
    try {
      if (!store.owner()) throw new Usage(noOwner);
      const devices = store.tokens();
      if (command === "devices") {
        if (devices.length === 0) console.log("No appOS shell is signed in to this host.");
        const day = (t: number) => new Date(t).toISOString().slice(0, 16).replace("T", " ");
        for (const d of devices)
          console.log(`${d.hash.slice(0, DEVICE_ID)}  ${d.clientId}  signed in ${day(d.created)}${d.used ? `, last used ${day(d.used)}` : ""}`);
        return 0;
      }
      const id = positionals[0] ?? "";
      if (positionals.length !== 1 || id.length < DEVICE_ID) throw new Usage("Name one device by its id from apposd devices: apposd revoke <device>");
      const match = devices.filter((d) => d.hash.startsWith(id));
      if (match.length !== 1) {
        console.error(`apposd: no signed-in device has the id ${id}. See apposd devices.`);
        return 1;
      }
      store.revokeToken(match[0]!.hash);
      console.log(`apposd: ${match[0]!.clientId} (${id}) is signed out of this host.`);
      return 0;
    } finally {
      store.close();
    }
  }

  if (command === "init" || command === "passwd") {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const store = openStore(db);
    try {
      const existing = store.owner();
      if (command === "init" && existing) throw new Usage(`This host already has an owner (${existing.name}). To change the password: apposd passwd`);
      if (command === "passwd" && !existing) throw new Usage(noOwner);
      const fromStdin = values["password-stdin"] === true;
      const suppliedName = values.name?.trim();
      if (command === "init" && fromStdin && !suppliedName)
        throw new Usage("Pass a non-empty --name <your name> when using init --password-stdin.");
      const password = await readPassword(fromStdin);
      const hash = await hashPassword(password);
      if (command === "init") {
        const name =
          suppliedName || (await ask("Your name, as appOS shows this host's account: ")).trim();
        if (!name) throw new Usage("Give a name: apposd init --name <your name>");
        store.setOwner({ id: `u_${randomBytes(12).toString("base64url")}`, name: name.slice(0, 100), password: hash });
        console.log(`apposd: ${name} owns this host. Start it with: apposd start${values.data ? ` --data ${dataDir}` : ""}`);
      } else {
        store.setOwner({ ...existing!, password: hash });
        store.revokeAllTokens();
        store.endAllSessions();
        console.log("apposd: the password changed, and every appOS shell and every sign-in on this host's pages was signed out.");
      }
    } finally {
      store.close();
    }
    return 0;
  }

  if (command === "start") {
    const port = int(values.port, "--port", 8787);
    const origin = values.origin ?? (port === 80 ? "http://localhost" : `http://localhost:${port}`);
    const callMs = int(values["call-ms"], "--call-ms", DEFAULT_LIMITS.callMs);
    const host = await createApposd({
      dataDir,
      origin,
      alwaysOn: values["always-on"] === true,
      localNetwork: values["local-network"] === true,
      limits: { memoryMb: int(values["box-memory-mb"], "--box-memory-mb", DEFAULT_LIMITS.memoryMb), callMs },
      maxBoxes: int(values["max-boxes"], "--max-boxes", 32),
    });
    try {
      await checkBoxes();
    } catch (e) {
      await host.close();
      const linux = process.platform === "linux" ? `\nOn Linux, see README.md's "Run it on Linux" for bubblewrap and AppArmor.` : "";
      throw new Error(`this machine can't run a file's box, so the host won't start: ${e instanceof Error ? e.message : String(e)}${linux}`, { cause: e });
    }
    const server = await listenFetch({ fetch: host.fetch }, { port, host: values.listen ?? "127.0.0.1" });
    console.error(`[apposd] listening on ${values.listen ?? "127.0.0.1"}:${server.port}, data in ${dataDir}`);
    // The shell checks that the host names itself by the address typed, so only this one adds it.
    console.error(`[apposd] Add it in appOS (Settings → Accounts → Add account → Custom) as: ${host.origin}`);
    let closing = false;
    const close = async () => {
      if (closing) return;
      closing = true;
      console.error("[apposd] stopping: every box ends, every file stays.");
      // Responses get one call window to finish, then open streams are cut; it resolves once every handler settled.
      await server.close(Math.min(callMs, 2_147_483_647));
      await host.close();
      process.exit(0);
    };
    process.on("SIGINT", close);
    process.on("SIGTERM", close);
    return await new Promise<number>(() => {});
  }
  throw new Usage(`Unknown command ${JSON.stringify(command)}.\n\n${USAGE}`);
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
    if (password.length < MIN_PASSWORD) throw new Usage(`A password is at least ${MIN_PASSWORD} characters.`);
    return password;
  }
  if (!process.stdin.isTTY) throw new Usage("No terminal to ask for a password on: pass --password-stdin and pipe it in.");
  const first = await ask("Password that approves appOS here: ", true);
  if (first.length < MIN_PASSWORD) throw new Usage(`A password is at least ${MIN_PASSWORD} characters.`);
  const again = await ask("The same password again: ", true);
  if (first !== again) throw new Usage("The passwords differ.");
  return first;
}

function ask(question: string, hidden = false): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: true });
    if (hidden) {
      // Echo nothing of what's typed after the question.
      const out = rl as unknown as { _writeToOutput: (s: string) => void };
      out._writeToOutput = (s) => {
        if (s.includes(question)) process.stderr.write(question);
      };
    }
    // Ctrl-D closes the prompt without calling its answer callback.
    rl.once("close", () => resolve(""));
    rl.question(question, (answer) => {
      resolve(answer);
      rl.close();
      if (hidden) process.stderr.write("\n");
    });
  });
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (e: unknown) => {
    if (e instanceof Usage || (e instanceof TypeError && "code" in e && String(e.code).startsWith("ERR_PARSE_ARGS"))) {
      console.error(`apposd: ${(e as Error).message}`);
      process.exit(2);
    }
    console.error(`apposd: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  },
);
