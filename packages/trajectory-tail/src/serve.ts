// trajectory-tail serve: many sessions' traces on one port, for this machine's own server to pass on to its signed-in
// clients (nomOS proxies it; the logs hold secrets, so nothing else may read it).
//
//   /<name>/…   a warm trace (`--warm <name>=<source>`): kept running, and switched to the source's next session when it
//               names another. A source is a project folder (its newest Claude Code log, as `watch` follows) or a JSON
//               file whose `sessionId` names the session (nomOS Server's nom-session.json: nom's own, which sub-agents'
//               and other sessions in the same folder can't take over).
//   /<id>/…     a session on this machine by its id: Claude Code's, Antigravity's conversation or Codex's thread
//               (agents.ts finds it, only in those agents' own folders). Started on the first request and stopped once
//               no page has had it open for IDLE_MS. At most MAX_ON_DEMAND at once (a big log's trace holds about 1.5x
//               its size).
//
// Under each, a trace host's own routes (host.ts): the viewer at `/`, the Statewire attach over HTTP (`stream`,
// `frames`: the viewer uses the HTTP transport so a proxy passes plain requests), `blobs/<digest>`, `assets/…`. Its
// fonts beyond Latin are its one root-absolute URL (alto-ui's fonts.css: /__alto/fonts/<file>), answered at the root
// here; a server passing it on answers them at its own root (nomOS serves the same files there). The
// tailer's ingest (`files/…`) is not served: the tailer here reaches its trace's handler in-process.
//
// It listens on 127.0.0.1 only and takes requests that name it as 127.0.0.1 or localhost (host.ts localOnly). With
// `token` (TRAJECTORY_TAIL_TOKEN), every request must carry it as `Authorization: Bearer <token>`: then only the server that
// holds it reads (nomOS Server makes one per run), not every process or page on the machine.
import { timingSafeEqual } from "node:crypto";
import { readdirSync, readFileSync, statSync, type Stats } from "node:fs";
import { basename, join } from "node:path";
import { findSession, kinds, sessionLog, sessionOfLog, type Found, type Stores } from "./agents.ts";
import { listenLocal, staticFile, traceHandler, type TraceHandler } from "./host.ts";
import { tail } from "./tailer.ts";
import { createTrace } from "./trace.ts";

/** An on-demand trace no page had open for this long stops. */
const IDLE_MS = 10 * 60_000;
const MAX_ON_DEMAND = 4;
/** How often a warm trace's source is read for its session. */
const FOLLOW_MS = 30_000;
const NAME = /^[a-z][a-z0-9-]{0,31}$/;

export interface ServeOptions {
  port: number;
  /** The agents' stores (agents.ts). */
  stores: Stores;
  viewer: string;
  fonts: string;
  /** name → a project folder or a JSON file with `sessionId`. */
  warm: Record<string, string>;
  subagents: boolean;
  token?: string | undefined;
  log?: (line: string) => void;
}

interface Running {
  log: string;
  /** The session's id. */
  session: string;
  served: TraceHandler;
  stopTail: () => void;
  /** Pages attached now (open `stream` answers), and when the last request came. */
  open: number;
  usedAt: number;
}

/** Claude Code's folder for the project at `cwd`: its path with a dash for each other character, a long one cut and told apart by a hash. */
function projectName(cwd: string): string {
  const name = cwd.replace(/[^A-Za-z0-9]/g, "-");
  if (name.length <= 200) return name;
  let hash = 0;
  for (let i = 0; i < cwd.length; i++) hash = ((hash << 5) - hash + cwd.charCodeAt(i)) | 0;
  return `${name.slice(0, 200)}-${Math.abs(hash).toString(36)}`;
}

/** The newest session log of the project for `cwd`. */
export function newestLog(projects: string, cwd: string): string | undefined {
  const project = projectName(cwd);
  const dir = join(projects, project);
  const ifPresent = <T>(read: () => T) => {
    try {
      return read();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  };
  let newest: { path: string; at: number } | undefined;
  for (const name of ifPresent(() => readdirSync(dir)) ?? []) {
    const role = kinds["claude-code"].roleOf(`${project}/${name}`);
    if (!role?.log || role.role !== "main") continue;
    const path = join(dir, name);
    const file = ifPresent(() => statSync(path));
    if (file?.isFile() && (!newest || file.mtimeMs > newest.at)) {
      newest = { path, at: file.mtimeMs };
    }
  }
  return newest?.path;
}

/** The Claude Code log a warm source names now. */
function sourceLog(projects: string, source: string): Found | undefined {
  let entry: Stats | undefined;
  try {
    entry = statSync(source, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }

  let log: string | undefined;
  // Project logs can outlive their folder. Only a missing source needs the suffix rule.
  if (entry?.isDirectory() || (!entry && !source.endsWith(".json"))) {
    log = newestLog(projects, source);
  } else if (entry?.isFile()) {
    try {
      const id = (JSON.parse(readFileSync(source, "utf8")) as { sessionId?: unknown }).sessionId;
      log = typeof id === "string" ? sessionLog(projects, id) : undefined;
    } catch {
      return undefined;
    }
  }
  return log ? { kind: kinds["claude-code"], root: projects, log } : undefined;
}

const sameToken = (given: string | null, token: string) => {
  const a = Buffer.from(given ?? "");
  const b = Buffer.from(`Bearer ${token}`);
  return a.length === b.length && timingSafeEqual(a, b);
};

export async function serveTraces(o: ServeOptions): Promise<{ url: string; close(): Promise<void> }> {
  for (const name of Object.keys(o.warm)) if (!NAME.test(name)) throw new Error(`--warm ${name}: a name is lowercase letters, digits and dashes`);
  const say = o.log ?? (() => {});
  const running = new Map<string, Running>();

  const start = (found: Found): Running => {
    const { kind, root, log } = found;
    const session = sessionOfLog(found);
    const trace = createTrace(session, kind);
    const served = traceHandler(trace, { viewer: o.viewer, fonts: o.fonts, allowedOrigins: listening.origins });
    const tailer = tail({
      url: "http://trace",
      token: served.token,
      root,
      log,
      parts: kind.parts(log, o.subagents),
      fetch: (input, init) => served.handler(new Request(input, init)),
      onError: (error) => say(`trajectory-tail: a chunk of ${basename(log)} failed (${error instanceof Error ? error.message : "unknown"}); sending again`),
    });
    return { log, session, served, stopTail: () => tailer.close(), open: 0, usedAt: Date.now() };
  };
  const stop = async (r: Running) => {
    r.stopTail();
    await r.served.close();
  };

  // Warm traces: started now, switched when their source names another session.
  const follow = async () => {
    for (const [name, source] of Object.entries(o.warm)) {
      const found = sourceLog(o.stores.projects, source);
      const was = running.get(name);
      if (!found || found.log === was?.log) continue;
      const r = start(found);
      running.set(name, r);
      say(`trajectory-tail: ${name} is session ${r.session}`);
      // Its pages' streams end with it, and they attach again to the new one.
      if (was) await stop(was);
    }
  };

  const sweep = async () => {
    for (const [key, r] of running) {
      if (key in o.warm || r.open > 0 || Date.now() - r.usedAt < IDLE_MS) continue;
      running.delete(key);
      await stop(r);
      say(`trajectory-tail: stopped session ${key} (no page for ${IDLE_MS / 60_000} minutes)`);
    }
  };

  /** Counts a page's open stream until its answer ends, or the page goes. */
  const counted = (r: Running, res: Response): Response => {
    if (!res.body || !(res.headers.get("content-type") ?? "").startsWith("text/event-stream")) return res;
    r.open++;
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      r.open--;
      r.usedAt = Date.now();
    };
    const reader = res.body.getReader();
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { done: finished, value } = await reader.read();
          if (finished) {
            end();
            controller.close();
          } else controller.enqueue(value);
        } catch (error) {
          end();
          controller.error(error);
        }
      },
      cancel(reason) {
        end();
        return reader.cancel(reason);
      },
    });
    return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
  };

  const handle = async (request: Request): Promise<Response> => {
    if (o.token && !sameToken(request.headers.get("authorization"), o.token)) return new Response("Not yours", { status: 401 });
    const url = new URL(request.url);
    const [, key = "", ...rest] = url.pathname.split("/");
    if (!key) return new Response("Not found", { status: 404 });
    // The viewer's one root-absolute URL: alto-ui's fonts beyond Latin (Cyrillic, Vietnamese, box drawing).
    if (key === "__alto" && rest[0] === "fonts" && rest.length === 2 && request.method === "GET") return staticFile(rest[1]!, o.fonts);
    // The page's links are relative to its folder.
    if (rest.length === 0) return new Response(null, { status: 308, headers: { location: `./${key}/` } });
    const sub = `/${rest.join("/")}`;
    if (sub.startsWith("/files/") || sub === "/ws" || sub.startsWith("/mcp")) return new Response("Not found", { status: 404 });
    let r = running.get(key);
    if (!r) {
      const found = key in o.warm ? undefined : findSession(o.stores, key);
      if (!found) return new Response(key in o.warm ? "Not started yet" : "No such session", { status: key in o.warm ? 503 : 404 });
      if ([...running.keys()].filter((k) => !(k in o.warm)).length >= MAX_ON_DEMAND) return new Response("Too many sessions open", { status: 503, headers: { "retry-after": "60" } });
      running.set(key, (r = start(found)));
      say(`trajectory-tail: started ${found.kind.agent} session ${key}`);
    }
    r.usedAt = Date.now();
    const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer();
    const inner = new Request(new URL(`${sub}${url.search}`, url.origin), { method: request.method, headers: request.headers, body, signal: request.signal });
    return counted(r, await r.served.handler(inner));
  };

  const listening = await listenLocal(o.port, handle);
  try {
    await follow();
  } catch (error) {
    await listening.close();
    await Promise.allSettled([...running.values()].map(stop));
    throw error;
  }
  const following = setInterval(() => void follow().catch(() => {}), FOLLOW_MS);
  const sweeping = setInterval(() => void sweep().catch(() => {}), 60_000);
  return {
    url: listening.url,
    close: async () => {
      clearInterval(following);
      clearInterval(sweeping);
      await listening.close();
      for (const r of running.values()) await stop(r);
    },
  };
}
