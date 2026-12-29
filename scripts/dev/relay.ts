// The Alto dev relay: a few endpoints on the dashboard's Vite dev server.
//
//   POST /__alto/push          `alto push` uploads an app (token required)
//   POST /__alto/mcp           MCP (streamable HTTP) with the Alto tools (token required)
//   GET  /__alto/cli.mjs       the zero-dependency `alto` CLI, for other machines
//   GET  /__alto/relay/token   the token, for the dashboard page itself only
//   GET  /__alto/relay/events  SSE stream the open dashboard listens on
//   POST /__alto/relay/reply   the dashboard's answers to pushes and tool calls
//   GET  /__alto/relay/bundles/<id>  uploaded bundles, fetched by the dashboard
//   GET  /__alto/relay/repo-apps         the apps of the repository's apps/ folder that /dev/run lists
//   POST /__alto/relay/repo-apps/<dir>   runs one from its source (`alto dev apps/<dir>`, which builds it again on
//                                         every change) and answers the dev link it prints, once its first build is in
//
// Apps live in the browser's IndexedDB, so the relay holds nothing itself: it
// hands uploads and tool calls to the newest open dashboard tab and waits for
// its answer. The token is random, kept in .alto-token (gitignored; .appos-token before the Alto rename) and
// printed when the dev server starts.
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import type { Plugin } from "vite";
import { TOOL_DEFS } from "../../workers/dashboard/src/agents/tools/tool-defs.ts";
import { bundleCli } from "../cli-bundle.ts";

/**
 * The biggest upload the relay takes. 128 MiB: the Code app's signed bundle is 111 MiB, most of it Code-OSS's
 * workbench and its terminal's Linux image.
 */
const MAX_UPLOAD = 128 * 1024 * 1024;
const PUSH_TIMEOUT_MS = 20_000;
const CALL_TIMEOUT_MS = 60_000;
/** How long an app's first build from source may take: Code's is minutes. */
const REPO_BUILD_TIMEOUT_MS = 600_000;
const REPO = join(import.meta.dirname, "../..");
const REPO_APPS = join(REPO, "apps");

/** The apps Developer's sidebar lists, for now: these folders of apps/. */
const REPO_SHOWN = new Set(["braindump", "browse", "clock", "draw", "files", "frame", "kit", "pages", "slides"]);

/** Those apps: each folder with a manifest, by name, with its icon as a data URL. */
function repoApps() {
  return readdirSync(REPO_APPS)
    .filter((dir) => REPO_SHOWN.has(dir))
    .flatMap((dir) => {
      const manifest = join(REPO_APPS, dir, "manifest.json");
      if (!existsSync(manifest)) return [];
      const { name, description } = JSON.parse(readFileSync(manifest, "utf8")) as { name?: string; description?: string };
      const icon = join(REPO_APPS, dir, "public/icon.svg");
      return [{ dir, name: name ?? dir, description, icon: existsSync(icon) ? `data:image/svg+xml;base64,${readFileSync(icon).toString("base64")}` : undefined }];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
const KEEP_BUNDLES = 20;
const MCP_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

/** The token in `file`; else the one in `old` (its name before the Alto rename, left as it is), else a new one. */
function loadToken(file: string, old: string): string {
  for (const f of [file, old]) {
    if (!existsSync(f)) continue;
    const existing = readFileSync(f, "utf8").trim();
    if (existing.length < 32) continue;
    if (f === old) writeFileSync(file, existing + "\n", { mode: 0o600 });
    return existing;
  }
  const token = randomBytes(24).toString("base64url");
  writeFileSync(file, token + "\n", { mode: 0o600 });
  return token;
}

interface Client {
  res: ServerResponse;
}

interface Pending {
  resolve: (reply: Reply) => void;
  timer: NodeJS.Timeout;
}

interface Reply {
  ok: boolean;
  result?: unknown;
  error?: string;
}

interface StoredPush {
  id: string;
  slot: string;
  bundle: Uint8Array;
}

function isLoopback(address: string | undefined) {
  return (
    address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1"
  );
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_UPLOAD) {
        reject(new Error("Upload too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function createRelay(
  token: string,
  {
    cli,
  }: {
    /** The CLI it serves at /__alto/cli.mjs (bundleCli). */
    cli?: () => Promise<string>;
  } = {},
) {
  const clients: Client[] = [];
  const pending = new Map<string, Pending>();
  const bundles = new Map<string, StoredPush>();
  /** Pushes that arrived with no dashboard open; delivered on connect. */
  const queued: StoredPush[] = [];
  /** The repository apps running from source (`alto dev`), by folder: the process, the link it printed, what it last said. */
  const repoRuns = new Map<string, { child: ChildProcess; link?: string; said: string; exited: boolean; waiters: Set<() => void> }>();
  const expected = Buffer.from(token);

  const tokenOk = (given: string | null | undefined) => {
    if (!given) return false;
    const b = Buffer.from(given);
    return b.length === expected.length && timingSafeEqual(b, expected);
  };
  const authorized = (req: IncomingMessage, url: URL) => {
    const header = req.headers.authorization;
    const bearer = header?.startsWith("Bearer ") ? header.slice(7).trim() : undefined;
    return tokenOk(bearer ?? url.searchParams.get("token"));
  };

  const newest = () => clients[clients.length - 1];

  const send = (client: Client, event: string, data: unknown) =>
    client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  const keep = (push: StoredPush) => {
    bundles.set(push.id, push);
    while (bundles.size > KEEP_BUNDLES) bundles.delete(bundles.keys().next().value!);
  };

  /** Sends an event to the newest dashboard and waits for its reply. */
  const ask = (event: "push" | "call", data: { id: string }, timeoutMs: number) =>
    new Promise<Reply>((resolve) => {
      const client = newest();
      if (!client) {
        resolve({ ok: false, error: "no-dashboard" });
        return;
      }
      const timer = setTimeout(() => {
        pending.delete(data.id);
        resolve({ ok: false, error: "timeout" });
      }, timeoutMs);
      pending.set(data.id, { resolve, timer });
      send(client, event, data);
    });

  async function handlePush(req: IncomingMessage, res: ServerResponse, url: URL) {
    const body = await readBody(req);
    const bundle = body;
    const slot = url.searchParams.get("slot") ?? undefined;
    if (!slot) throw new Error("slot missing: name the app with ?slot=<name>");
    const push: StoredPush = { id: randomUUID(), slot: slot.slice(0, 200), bundle };
    keep(push);
    if (!newest()) {
      queued.push(push);
      json(res, 202, {
        status: "queued",
        message: "No Alto tab is open. The app installs when you open Alto.",
      });
      return;
    }
    const reply = await ask("push", { id: push.id, slot: push.slot } as never, PUSH_TIMEOUT_MS);
    if (reply.ok) json(res, 200, reply.result);
    else if (reply.error === "timeout") {
      json(res, 504, { status: "timeout", message: "Alto did not answer in time." });
    } else json(res, 422, { status: "error", message: reply.error });
  }

  /**
   * Runs apps/<dir> from its source: `alto dev` on it, once, which builds it, serves it on this computer and builds it
   * again on every change to the folder. Answers the dev link it prints for this dev server (/dev/run#<port>.<key>),
   * once its first build is in, for the dashboard that asked to open it.
   */
  async function handleRepoApp(res: ServerResponse, dir: string, origin: string) {
    if (!REPO_SHOWN.has(dir) || !existsSync(join(REPO_APPS, dir, "manifest.json"))) return json(res, 404, { message: `No app at apps/${dir}.` });
    let run = repoRuns.get(dir);
    if (!run || run.exited) {
      const child = spawn(process.execPath, ["scripts/alto.mjs", "dev", `apps/${dir}`, "--json", "--url", origin], {
        cwd: REPO,
        stdio: ["ignore", "pipe", "pipe"],
        // The app's own build, as `pnpm alto dev` in a shell makes it: not this dev server's NODE_ENV, under which
        // its React is the development one and the page fails on the shell's shared React.
        env: { ...process.env, NODE_ENV: "production" },
      });
      const started: NonNullable<typeof run> = { child, said: "", exited: false, waiters: new Set() };
      run = started;
      repoRuns.set(dir, started);
      const wake = () => {
        for (const w of started.waiters) w();
      };
      let lines = "";
      // --json: one JSON line per event on stdout; {"link"} comes once the first build is in.
      child.stdout?.on("data", (chunk: Buffer) => {
        lines += chunk.toString("utf8");
        for (let at = lines.indexOf("\n"); at >= 0; at = lines.indexOf("\n")) {
          const line = lines.slice(0, at);
          lines = lines.slice(at + 1);
          try {
            const event = JSON.parse(line) as { link?: string };
            if (event.link) started.link = event.link;
          } catch {
            // Not one of its events.
          }
        }
        wake();
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        started.said = (started.said + chunk.toString("utf8")).slice(-2000);
        wake();
      });
      child.once("exit", () => {
        started.exited = true;
        wake();
      });
    }
    const running = run;
    await new Promise<void>((resolve) => {
      const done = () => {
        if (!running.link && !running.exited) return;
        clearTimeout(timer);
        running.waiters.delete(done);
        resolve();
      };
      const timer = setTimeout(() => {
        running.waiters.delete(done);
        resolve();
      }, REPO_BUILD_TIMEOUT_MS);
      running.waiters.add(done);
      done();
    });
    if (running.link) return json(res, 200, { link: running.link });
    json(res, 422, { message: running.said.trim().split("\n").at(-1) ?? "The build didn't finish." });
  }
  /** Stops the apps running from source, with the dev server. */
  const stop = () => {
    for (const { child } of repoRuns.values()) child.kill();
  };

  async function handleMcp(req: IncomingMessage, res: ServerResponse) {
    if (req.method !== "POST") {
      res.writeHead(405, { allow: "POST" });
      res.end();
      return;
    }
    let msg: { jsonrpc?: string; id?: string | number | null; method?: string; params?: any };
    try {
      msg = JSON.parse((await readBody(req)).toString("utf8"));
    } catch {
      json(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }
    if (Array.isArray(msg)) {
      json(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batches are not supported" } });
      return;
    }
    // Notifications and responses get no body.
    if (msg.id === undefined || msg.id === null) {
      res.writeHead(202);
      res.end();
      return;
    }
    const ok = (result: unknown) => json(res, 200, { jsonrpc: "2.0", id: msg.id, result });
    const fail = (code: number, message: string) =>
      json(res, 200, { jsonrpc: "2.0", id: msg.id, error: { code, message } });

    switch (msg.method) {
      case "initialize": {
        const asked = msg.params?.protocolVersion;
        return ok({
          protocolVersion: MCP_VERSIONS.includes(asked) ? asked : MCP_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "alto", title: "Alto", version: "0.0.1" },
          instructions:
            "Tools run inside the open Alto dashboard tab. Build apps as dev apps " +
            "(create_dev_app, write_file), check them with get_app_logs after open_app, " +
            "and promote_dev_app to put one on the home screen.",
        });
      }
      case "ping":
        return ok({});
      case "tools/list":
        return ok({ tools: TOOL_DEFS });
      case "tools/call": {
        const name = msg.params?.name;
        if (typeof name !== "string" || !TOOL_DEFS.some((t) => t.name === name)) {
          return fail(-32602, `Unknown tool: ${name}`);
        }
        const reply = await ask(
          "call",
          { id: randomUUID(), name, args: msg.params?.arguments ?? {} } as never,
          CALL_TIMEOUT_MS,
        );
        if (reply.ok) {
          const result = reply.result;
          return ok({
            content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
            ...(result && typeof result === "object" && !Array.isArray(result)
              ? { structuredContent: result }
              : {}),
            isError: false,
          });
        }
        const text =
          reply.error === "no-dashboard"
            ? "No Alto tab is open. Open the Alto dashboard in a browser, then retry."
            : reply.error === "timeout"
              ? "Alto did not answer in time."
              : (reply.error ?? "Tool failed");
        return ok({ content: [{ type: "text", text }], isError: true });
      }
      default:
        return fail(-32601, `Method not found: ${msg.method}`);
    }
  }

  async function handle(req: IncomingMessage, res: ServerResponse, next: () => void) {
    const url = new URL(req.url ?? "/", "http://relay.invalid");
    const p = url.pathname;
    if (!p.startsWith("/__alto/")) return next();

    try {
      if (p === "/__alto/cli.mjs" && req.method === "GET" && cli) {
        const text = await cli();
        res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
        res.end(text);
        return;
      }

      if (p === "/__alto/relay/token" && req.method === "GET") {
        // Only the dashboard page itself, loaded from this machine (directly
        // or through tailscale serve), may read the token. Sandboxed apps
        // run on other origins and get "same-site" or "cross-site".
        if (!isLoopback(req.socket.remoteAddress) || req.headers["sec-fetch-site"] !== "same-origin") {
          return json(res, 403, { error: "forbidden" });
        }
        return json(res, 200, { token });
      }

      const isRelay =
        p.startsWith("/__alto/relay/") || p === "/__alto/push" || p === "/__alto/mcp";
      if (!isRelay) return next();
      if (!authorized(req, url)) return json(res, 401, { error: "Bad or missing token" });

      if (p === "/__alto/relay/events" && req.method === "GET") {
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-store",
          connection: "keep-alive",
          "x-accel-buffering": "no",
        });
        res.write(": alto relay\n\n");
        const client: Client = { res };
        clients.push(client);
        const ping = setInterval(() => res.write(": ping\n\n"), 15_000);
        req.on("close", () => {
          clearInterval(ping);
          const i = clients.indexOf(client);
          if (i >= 0) clients.splice(i, 1);
        });
        // Deliver pushes that came in while no dashboard was open.
        for (const push of queued.splice(0)) {
          keep(push);
          void ask("push", { id: push.id, slot: push.slot } as never, PUSH_TIMEOUT_MS);
        }
        return;
      }

      if (p === "/__alto/relay/reply" && req.method === "POST") {
        const reply = JSON.parse((await readBody(req)).toString("utf8")) as Reply & { id: string };
        const waiter = pending.get(reply.id);
        if (waiter) {
          clearTimeout(waiter.timer);
          pending.delete(reply.id);
          waiter.resolve(reply);
        }
        res.writeHead(204);
        res.end();
        return;
      }

      const bundleMatch = /^\/__alto\/relay\/bundles\/([\w-]+)$/.exec(p);
      if (bundleMatch && req.method === "GET") {
        const push = bundles.get(bundleMatch[1]);
        if (!push) return json(res, 404, { error: "No such upload" });
        res.writeHead(200, { "content-type": "application/webbundle", "cache-control": "no-store" });
        res.end(push.bundle);
        return;
      }

      if (p === "/__alto/relay/repo-apps" && req.method === "GET") return json(res, 200, { apps: repoApps() });
      const repoApp = /^\/__alto\/relay\/repo-apps\/([a-z0-9-]+)$/.exec(p)?.[1];
      if (repoApp && req.method === "POST") return await handleRepoApp(res, repoApp, `http://localhost:${req.socket.localPort}`);

      if (p === "/__alto/push" && req.method === "POST") return await handlePush(req, res, url);
      if (p === "/__alto/mcp") return await handleMcp(req, res);
      return json(res, 404, { error: "Not found" });
    } catch (error) {
      if (!res.headersSent) {
        json(res, 400, { status: "error", message: error instanceof Error ? error.message : String(error) });
      }
    }
  }

  return { handle, stop };
}

/** Vite plugin: mounts the relay on the dev server and prints the token. */
export function altoRelay(): Plugin {
  return {
    name: "alto-relay",
    apply: "serve",
    configureServer(server) {
      // At the repo's root, where `pnpm alto` looks for it, whichever folder the dev server serves.
      const token = loadToken(join(import.meta.dirname, "../../.alto-token"), join(import.meta.dirname, "../../.appos-token"));
      const relay = createRelay(token, { cli: bundleCli });
      server.middlewares.use((req, res, next) => void relay.handle(req, res, next));
      server.httpServer?.once("close", relay.stop);
      process.once("exit", relay.stop);
      server.httpServer?.once("listening", () => {
        server.config.logger.info(
          `\n  Alto relay token: ${token}  (saved in .alto-token)\n` +
            `  push:  pnpm alto push <dir|file.wbn>\n` +
            `  MCP:   POST /__alto/mcp  with  Authorization: Bearer <token>\n`,
        );
      });
    },
  };
}
