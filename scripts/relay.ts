// The appOS dev relay: a few endpoints on the dashboard's Vite dev server.
//
//   POST /__appos/push          `appos push` uploads an app (token required);
//                               ?dev=1 (`appos dev`) also tells every open
//                               dashboard, so open views of it reload
//   POST /__appos/pack          packs uploaded files into a .wbn for `appos
//                               push`/`sign` to sign (token required)
//   POST /__appos/mcp           MCP (streamable HTTP) with the appOS tools (token required)
//   /__appos/api/documents[/<id>]  Markdown documents for agents (token required, scripts/documents.ts)
//   GET  /__appos/cli.mjs       the zero-dependency `appos` CLI, for other machines
//   GET  /__appos/relay/token   the token, for the dashboard page itself only
//   GET  /__appos/relay/events  SSE stream the open dashboard listens on
//   POST /__appos/relay/reply   the dashboard's answers to pushes and tool calls
//   GET  /__appos/relay/bundles/<id>  uploaded bundles, fetched by the dashboard
//
// Apps live in the browser's IndexedDB, so the relay holds nothing itself: it
// hands uploads and tool calls to the newest open dashboard tab and waits for
// its answer. The token is random, kept in .appos-token (gitignored) and
// printed when the dev server starts.
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import type { Plugin } from "vite";
import { packFiles } from "../src/lib/pack.ts";
import { DOCUMENT_TOOL_DEFS, TOOL_DEFS } from "../src/lib/tool-defs.ts";
import { createDocuments, DocError, type Documents } from "./documents.ts";

/**
 * The biggest upload the relay takes. 128 MiB: the VS Code app's signed bundle is 106 MiB with Code-OSS's workbench
 * (63 MiB), its extension runner's esbuild (4 MiB, gzipped), its terminal's Linux kernel (5 MiB, gzipped) and its
 * distro image (33 MiB).
 */
export const MAX_UPLOAD = 128 * 1024 * 1024;
const PUSH_TIMEOUT_MS = 20_000;
const CALL_TIMEOUT_MS = 60_000;
const KEEP_BUNDLES = 20;
const MCP_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export function loadToken(file: string): string {
  if (existsSync(file)) {
    const existing = readFileSync(file, "utf8").trim();
    if (existing.length >= 32) return existing;
  }
  const token = randomBytes(24).toString("base64url");
  writeFileSync(file, token + "\n", { mode: 0o600 });
  return token;
}

interface Client {
  id: string;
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

export function createRelay(
  token: string,
  {
    cliPath,
    documents = createDocuments(),
    openDocuments = false,
  }: {
    cliPath?: string;
    documents?: Documents;
    /** APPOS_DOCUMENTS_NO_AUTH=1: /__appos/api/documents without the token. */
    openDocuments?: boolean;
  } = {},
) {
  const clients: Client[] = [];
  const pending = new Map<string, Pending>();
  const bundles = new Map<string, StoredPush>();
  /** Pushes that arrived with no dashboard open; delivered on connect. */
  const queued: StoredPush[] = [];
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
    let bundle: Uint8Array;
    let slot = url.searchParams.get("slot") ?? undefined;
    if ((req.headers["content-type"] ?? "").startsWith("application/json")) {
      const parsed = JSON.parse(body.toString("utf8")) as {
        slot?: string;
        files?: { path: string; data: string }[];
      };
      if (!Array.isArray(parsed.files)) throw new Error("files[] missing");
      bundle = packFiles(
        parsed.files.map((f) => ({ path: f.path, body: Buffer.from(f.data, "base64") })),
      );
      slot ??= parsed.slot;
    } else {
      bundle = body;
    }
    if (!slot) throw new Error("slot missing: name the app with ?slot=<name>");
    const push: StoredPush = { id: randomUUID(), slot: slot.slice(0, 200), bundle };
    keep(push);
    if (!newest()) {
      queued.push(push);
      json(res, 202, {
        status: "queued",
        message: "No appOS tab is open. The app installs when you open appOS.",
      });
      return;
    }
    const reply = await ask("push", { id: push.id, slot: push.slot } as never, PUSH_TIMEOUT_MS);
    // A dev push: every dashboard tab re-reads its apps, and a view of this
    // app in any of them reloads with the new bundle (AppPane, by hash).
    if (reply.ok && url.searchParams.get("dev") === "1") {
      for (const client of clients) send(client, "changed", reply.result);
    }
    if (reply.ok) json(res, 200, reply.result);
    else if (reply.error === "timeout") {
      json(res, 504, { status: "timeout", message: "appOS did not answer in time." });
    } else json(res, 422, { status: "error", message: reply.error });
  }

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
          protocolVersion: MCP_VERSIONS.includes(asked) ? asked : MCP_VERSIONS[1],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "appos", title: "appOS", version: "0.0.1" },
          instructions:
            "Tools run inside the open appOS dashboard tab. Build apps as dev apps " +
            "(create_dev_app, write_file), check them with get_app_logs after open_app, " +
            "and promote_dev_app to put one on the home screen. Markdown documents " +
            "(list_documents, read_document, write_document with baseRev, create_document) " +
            "live in the appOS cloud and work with no tab open.",
        });
      }
      case "ping":
        return ok({});
      case "tools/list":
        return ok({ tools: [...TOOL_DEFS, ...DOCUMENT_TOOL_DEFS] });
      case "tools/call": {
        const name = msg.params?.name;
        if (DOCUMENT_TOOL_DEFS.some((t) => t.name === name)) {
          try {
            const result = await documents.call(name, msg.params?.arguments ?? {});
            return ok({
              content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
              structuredContent: result,
              isError: false,
            });
          } catch (e) {
            const body = e instanceof DocError ? { error: e.message, ...e.body } : { error: String(e) };
            return ok({ content: [{ type: "text", text: JSON.stringify(body, null, 2) }], structuredContent: body, isError: true });
          }
        }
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
            ? "No appOS tab is open. Open the appOS dashboard in a browser, then retry."
            : reply.error === "timeout"
              ? "appOS did not answer in time."
              : (reply.error ?? "Tool failed");
        return ok({ content: [{ type: "text", text }], isError: true });
      }
      default:
        return fail(-32601, `Method not found: ${msg.method}`);
    }
  }

  async function handleDocuments(req: IncomingMessage, res: ServerResponse, p: string) {
    const id = p.slice("/__appos/api/documents".length).replace(/^\//, "");
    const body = async () => {
      try {
        return JSON.parse((await readBody(req)).toString("utf8") || "{}") as Record<string, unknown>;
      } catch {
        throw new DocError(400, "Send JSON.");
      }
    };
    try {
      if (!id && req.method === "GET") return json(res, 200, await documents.list());
      if (!id && req.method === "POST") {
        const b = await body();
        return json(res, 201, b.link !== undefined ? await documents.add(b.link) : await documents.create(b.title, b.markdown ?? ""));
      }
      if (id && req.method === "GET") return json(res, 200, await documents.read(id));
      if (id && req.method === "PUT") {
        const b = await body();
        return json(res, 200, await documents.write(id, b.markdown, b.baseRev));
      }
      return json(res, 405, { error: "Not allowed" });
    } catch (e) {
      if (e instanceof DocError) return json(res, e.status, { error: e.message, ...e.body });
      throw e;
    }
  }

  async function handle(req: IncomingMessage, res: ServerResponse, next: () => void) {
    const url = new URL(req.url ?? "/", "http://relay.invalid");
    const p = url.pathname;
    if (!p.startsWith("/__appos/")) return next();

    try {
      if (p === "/__appos/cli.mjs" && req.method === "GET" && cliPath) {
        res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
        res.end(readFileSync(cliPath));
        return;
      }

      if (p === "/__appos/relay/token" && req.method === "GET") {
        // Only the dashboard page itself, loaded from this machine (directly
        // or through tailscale serve), may read the token. Sandboxed apps
        // run on other origins and get "same-site" or "cross-site".
        if (!isLoopback(req.socket.remoteAddress) || req.headers["sec-fetch-site"] !== "same-origin") {
          return json(res, 403, { error: "forbidden" });
        }
        return json(res, 200, { token });
      }

      if (p === "/__appos/api/documents" || p.startsWith("/__appos/api/documents/")) {
        if (!openDocuments && !authorized(req, url)) return json(res, 401, { error: "Bad or missing token" });
        return await handleDocuments(req, res, p);
      }

      const isRelay =
        p.startsWith("/__appos/relay/") || p === "/__appos/push" || p === "/__appos/pack" || p === "/__appos/mcp";
      if (!isRelay) return next();
      if (!authorized(req, url)) return json(res, 401, { error: "Bad or missing token" });

      if (p === "/__appos/relay/events" && req.method === "GET") {
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-store",
          connection: "keep-alive",
          "x-accel-buffering": "no",
        });
        res.write(": appos relay\n\n");
        const client: Client = { id: randomUUID(), res };
        clients.push(client);
        const ping = setInterval(() => res.write(": ping\n\n"), 15_000);
        req.on("close", () => {
          clearInterval(ping);
          const i = clients.indexOf(client);
          if (i >= 0) clients.splice(i, 1);
        });
        send(client, "hello", { clientId: client.id });
        // Deliver pushes that came in while no dashboard was open.
        while (queued.length) {
          const push = queued.shift()!;
          void ask("push", { id: push.id, slot: push.slot } as never, PUSH_TIMEOUT_MS);
        }
        return;
      }

      if (p === "/__appos/relay/reply" && req.method === "POST") {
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

      const bundleMatch = /^\/__appos\/relay\/bundles\/([\w-]+)$/.exec(p);
      if (bundleMatch && req.method === "GET") {
        const push = bundles.get(bundleMatch[1]);
        if (!push) return json(res, 404, { error: "No such upload" });
        res.writeHead(200, { "content-type": "application/webbundle", "cache-control": "no-store" });
        res.end(push.bundle);
        return;
      }

      if (p === "/__appos/push" && req.method === "POST") return await handlePush(req, res, url);
      if (p === "/__appos/pack" && req.method === "POST") {
        const parsed = JSON.parse((await readBody(req)).toString("utf8")) as {
          files?: { path: string; data: string }[];
        };
        if (!Array.isArray(parsed.files)) throw new Error("files[] missing");
        const bundle = packFiles(
          parsed.files.map((f) => ({ path: f.path, body: Buffer.from(f.data, "base64") })),
        );
        res.writeHead(200, { "content-type": "application/webbundle", "cache-control": "no-store" });
        res.end(bundle);
        return;
      }
      if (p === "/__appos/mcp") return await handleMcp(req, res);
      return json(res, 404, { error: "Not found" });
    } catch (error) {
      if (!res.headersSent) {
        json(res, 400, { status: "error", message: error instanceof Error ? error.message : String(error) });
      }
    }
  }

  return { handle, clientCount: () => clients.length };
}

/** Vite plugin: mounts the relay on the dev server and prints the token. */
export function apposRelay(): Plugin {
  return {
    name: "appos-relay",
    apply: "serve",
    configureServer(server) {
      const root = server.config.root;
      const token = loadToken(join(root, ".appos-token"));
      const relay = createRelay(token, {
        cliPath: join(import.meta.dirname, "appos.mjs"),
        documents: createDocuments({
          ...(process.env.APPOS_DOCUMENTS_FILE ? { file: process.env.APPOS_DOCUMENTS_FILE } : {}),
          ...(process.env.APPOS_CLOUD_URL ? { cloud: process.env.APPOS_CLOUD_URL } : {}),
        }),
        openDocuments: process.env.APPOS_DOCUMENTS_NO_AUTH === "1",
      });
      server.middlewares.use((req, res, next) => void relay.handle(req, res, next));
      server.httpServer?.once("listening", () => {
        server.config.logger.info(
          `\n  appOS relay token: ${token}  (saved in .appos-token)\n` +
            `  push:  pnpm appos push <dir|file.wbn>\n` +
            `  MCP:   POST /__appos/mcp  with  Authorization: Bearer <token>\n` +
            `  docs:  /__appos/api/documents${process.env.APPOS_DOCUMENTS_NO_AUTH === "1" ? "  (APPOS_DOCUMENTS_NO_AUTH: no token needed)" : ""}\n`,
        );
      });
    },
  };
}
