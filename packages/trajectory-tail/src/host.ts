// The trace host: one session's trace (trace.ts) served over Statewire on this machine, for the viewer and any other
// Statewire client, with the tailer's ingest beside it. It converts the session's own trajectory to the transcript tree
// here (@assistant-ui/trajectory/tree, its code highlighted), a step at a time, so a page only draws. It listens on
// 127.0.0.1 only and answers only requests that name it as 127.0.0.1 or localhost, from no page but its own.
//
//   State (the main document)
//     { info,                                  what heads the page: the trajectory's title, agent, end, steps, tokens, cost
//       tree,                                  the trajectory's node (its model, status, totals), its children the steps
//                                              after the sealed chunks (the tail), each a step node, kept as they change
//       chunks: [{ key, from, to, digest }],   its sealed steps: 64 at a time, each a keyed document
//       ingest: { bytes, lines, at } }
//   Keyed documents  ["<trajectory id>", "<n>"] → { steps: StepNode[] }: chunk n, steps from..to-1. A client includes
//                    the ones it shows (include / exclude). A sealed chunk is mounted again whole when one of its steps'
//                    nodes changes (a late tool result, a rewind past it, a notification or skill's instructions that a
//                    later step folds onto one of its calls).
//   Commands         include(keys), exclude(keys)
//   Routes           POST /files/<path>/chunks   the tailer's chunk of a file (path: its place in ~/.claude/projects,
//                                                one URL segment); Offset, Prefix-Digest, Complete, Restart headers;
//                                                the tailer's bearer token
//                    GET  /files/<path>/chunks   { acked }: where the tailer sends from
//                    GET  /blobs/<digest>        a tool output in full, where a step shows its first 16K characters
//                    GET  /, /assets/<file>      the viewer (viewer/dist), and /__alto/fonts/<file> its fonts: the
//                                                viewer's one root-absolute URL (alto-ui's fonts.css), so under a
//                                                path (serve.ts) the server's root answers it
//
// The tail changes as statepatch (@assistant-ui/trajectory/stream/statewire's writeStatepatch over unist-util-statepatch's
// diffTrees): a step's text that grows goes as an append, a new call as an add, a call that answers as the fields that
// changed, so a page's Statewire client keeps every node that didn't change. A step's node is made again only when its
// step changed or what later steps fold onto its calls did (foldKeyOf); every other step keeps its node.
//
// A step's tool output past OUTPUT_LIMIT characters is cut there before it is converted, ending with where the whole
// is (blobs/<digest>, relative to the page): the host holds the whole in memory.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { resource } from "@assistant-ui/tap";
import type { Action, Step, TrajectoryWithSteps } from "@assistant-ui/trajectory";
import type { LogFold } from "@assistant-ui/trajectory/convert";
import { writeStatepatch } from "@assistant-ui/trajectory/stream/statewire";
import { foldKeyOf, headerOf, highlight, stepToTree, totalsOf, treeContext, type StepNode, type TrajectoryNode, type TreeContext } from "@assistant-ui/trajectory/tree";
import { useEffect } from "react";
import { StatewireReject, getStateHost, serveHost, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { serve } from "statewire/node";
import { diffTrees, type StatepatchOp } from "unist-util-statepatch";
import type { Trace } from "./trace.ts";

export const CHUNK = 64;
/** A step's tool output is cut to this many characters; the rest is a blob. */
export const OUTPUT_LIMIT = 16_384;
/** Seal a chunk once this many steps follow it even when some of its calls haven't answered (a background task). */
const UNSETTLED_SEAL = 448;
/** The least time between two publishes; more when one takes longer (twice its time), so a huge session never starves ingest. */
const PUBLISH_MS = 50;

export type ChunkRef = { key: [string, string]; from: number; to: number; digest: string };
/** What heads the page, from the trajectory's own header and final metrics. */
export interface Info {
  title?: string;
  /** The agent that wrote it (claude-code, antigravity-cli, codex). */
  agent?: string;
  /** Its last step's time, which tells a stopped "running" one apart. */
  end?: string;
  steps?: number;
  input?: number;
  output?: number;
  cost?: number;
}
export interface State {
  info: Info | null;
  tree: TrajectoryNode | null;
  chunks: ChunkRef[];
  ingest: { bytes: number; lines: number; at: string | null };
}
export type Commands = {
  include(keys: [string, string][]): void;
  exclude(keys: [string, string][]): void;
};

const settled = (s: Step) => (s.actions ?? []).every((a) => a.output !== undefined || a.end_time !== undefined || a.task_detached);
const digestOf = (text: string) => createHash("sha256").update(text).digest("hex");

/** What the host converts of a step: the step itself, or a copy with its long tool outputs cut (the whole goes to `blobs`). */
function shown(step: Step, blobs: Map<string, string>): Step {
  const long = (a: Action) => a.output?.some((p) => typeof p.text === "string" && p.text.length > OUTPUT_LIMIT);
  if (!step.actions?.some(long)) return step;
  return {
    ...step,
    actions: step.actions.map((a) =>
      !long(a)
        ? a
        : {
            ...a,
            output: a.output!.map((p) => {
              if (typeof p.text !== "string" || p.text.length <= OUTPUT_LIMIT) return p;
              const digest = digestOf(p.text);
              blobs.set(digest, p.text);
              const more = Buffer.byteLength(p.text) - Buffer.byteLength(p.text.slice(0, OUTPUT_LIMIT));
              return { ...p, text: `${p.text.slice(0, OUTPUT_LIMIT)}\n\n[… ${Math.round(more / 1024)} KB more: blobs/${digest}]` };
            }),
          },
    ),
  };
}

/**
 * A step's node, and what later steps say of its calls: its task and skill calls (`tasks`, `skills`), the fold key over
 * those and any call a notification names (foldKeyOf), and `counts`, a cheap stand-in for it (how many notifications
 * each has, how long a skill's instructions are) that says when to work the key out again.
 */
interface Converted {
  node: StepNode;
  tasks: string[];
  skills: string[];
  counts: string;
  key: string;
}

/** The calls of `step` later steps can say something of. */
const foldsOf = (step: Step, c: Pick<Converted, "tasks" | "skills">, context: TreeContext) =>
  (step.actions ?? []).filter((a) => c.tasks.includes(a.action_id) || c.skills.includes(a.action_id) || context.notices.has(a.action_id));

const countsOf = (actions: Action[], context: TreeContext) =>
  actions.map((a) => `${context.notices.get(a.action_id)?.length ?? 0}:${context.skills.get(a.action_id)?.instructions?.length ?? -1}`).join(" ");

/** What later steps say of these calls, as foldKeyOf's text. */
const keyOf = (actions: Action[], entry: TrajectoryWithSteps, context: TreeContext) => actions.map((a) => foldKeyOf(a, entry, context)).join("\n");

const idKey = (node: { id?: unknown }) => node.id;

/** Keeps `state` (and the chunk documents) in step with the session's own trajectory: its steps as tree nodes. */
function publisher(trace: Trace, state: State, host: StatewireHost.StateHost, blobs: Map<string, string>, mounted: Set<string>) {
  const nodes = new Map<Step, Converted>();
  let cachedFold: LogFold | undefined;
  let chunks: StepNode[][] = [];
  /** The tail's tree as last written to `state.tree`, which the next one is diffed against. */
  let sent: TrajectoryNode | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;
  let again = false;
  let wait = PUBLISH_MS;
  let stopped = false;

  const publishOnce = async () => {
    const logs = trace.logs();
    const log = logs.find((l) => !l.sub);
    // The sub-agents' steps reach the session's only through what they fold onto its calls (a running task's words).
    let subagents = false;
    for (const l of logs) if (l !== log && l.ingest.fold.takeChanges().changed.size) subagents = true;
    if (!log) return;
    const tid = log.trajectoryId;
    const fold = log.ingest.fold;
    const { changed, removed } = fold.takeChanges();
    // After a restart, takeChanges() can't report the previous fold's steps.
    if (fold !== cachedFold || removed) nodes.clear();
    else for (const s of changed) nodes.delete(s);
    cachedFold = fold;

    const doc = trace.document();
    const entry = doc.trajectories.find((t) => t.trajectory_id === tid);
    if (!entry) return;
    const context = treeContext(doc);
    const steps = [...fold.steps];
    // A call a later step now says something else of (a notification, a skill's instructions, a running task's words):
    // its fold key is worked out again only when the counts moved, or a sub-agent wrote and it started tasks.
    for (const [s, c] of nodes) {
      const folds = c.tasks.length || c.skills.length || c.key ? foldsOf(s, c, context) : (s.actions ?? []).filter((a) => context.notices.has(a.action_id));
      if (!folds.length && !c.key) continue;
      const counts = countsOf(folds, context);
      if (counts === c.counts && !(subagents && c.tasks.length)) continue;
      const key = keyOf(folds, entry, context);
      if (key !== c.key) nodes.delete(s);
      else c.counts = counts;
    }
    const fresh: StepNode[] = [];
    steps.forEach((s, i) => {
      if (nodes.has(s)) return;
      const node = stepToTree(shown(s, blobs), i, entry, context, s);
      const calls = (kind: string) => node.children.flatMap((c) => (c.type === "call" && c.kind === kind ? [c.id] : []));
      const c = { tasks: calls("task"), skills: calls("skill") };
      const folds = foldsOf(s, c, context);
      nodes.set(s, { node, ...c, counts: countsOf(folds, context), key: keyOf(folds, entry, context) });
      fresh.push(node);
    });
    // Its code colored here, once: the page loads no highlighter.
    await highlight(fresh);
    if (stopped) return;
    const nodeOf = (s: Step) => nodes.get(s)!.node;

    let sealed = Math.min(chunks.length, Math.floor(steps.length / CHUNK));
    while ((sealed + 2) * CHUNK <= steps.length) {
      const range = steps.slice(sealed * CHUNK, (sealed + 1) * CHUNK);
      if (!range.every(settled) && steps.length - (sealed + 1) * CHUNK < UNSETTLED_SEAL) break;
      sealed++;
    }
    // Chunks whose nodes aren't the ones published (new, changed, moved) are mounted again.
    for (let i = 0; i < sealed; i++) {
      const range = steps.slice(i * CHUNK, (i + 1) * CHUNK).map(nodeOf);
      const was = chunks[i];
      if (was && was.length === range.length && was.every((n, j) => n === range[j])) continue;
      const value = { steps: range };
      const key: [string, string] = [tid, String(i)];
      host.mount("default", value, { key });
      mounted.add(key.join("\0"));
      chunks[i] = range;
      state.chunks[i] = { key, from: i * CHUNK, to: i * CHUNK + range.length, digest: digestOf(JSON.stringify(value)) };
    }
    for (let i = sealed; i < chunks.length; i++) {
      host.unmount("default", [tid, String(i)]);
      mounted.delete(`${tid}\0${i}`);
    }
    if (chunks.length > sealed) {
      chunks = chunks.slice(0, sealed);
      state.chunks.splice(sealed);
    }

    const tree: TrajectoryNode = { ...(headerOf(entry) as TrajectoryNode), totals: totalsOf(doc), children: steps.slice(sealed * CHUNK).map(nodeOf) };
    const ops: StatepatchOp[] = sent === undefined ? [{ op: "mount", value: tree }] : diffTrees(sent, tree, { key: idKey });
    writeStatepatch(state, "tree", ops);
    sent = tree;

    const t = entry.trajectory;
    const fm = t.final_metrics;
    const info: Info = {
      ...(t.title !== undefined && { title: t.title }),
      ...(t.agent?.name !== undefined && { agent: t.agent.name }),
      ...(t.end_time !== undefined && { end: t.end_time }),
      ...(fm?.total_steps !== undefined && { steps: fm.total_steps }),
      ...(fm?.total_input_tokens !== undefined && { input: fm.total_input_tokens }),
      ...(fm?.total_output_tokens !== undefined && { output: fm.total_output_tokens }),
      ...(fm?.total_cost_usd !== undefined && { cost: fm.total_cost_usd }),
    };
    if (JSON.stringify(state.info) !== JSON.stringify(info)) state.info = info;
  };

  const publish = async () => {
    timer = undefined;
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    const started = Date.now();
    try {
      await publishOnce();
      state.ingest = { bytes: trace.bytes, lines: trace.logs().reduce((n, l) => n + l.ingest.lines, 0), at: new Date().toISOString() };
    } catch (error) {
      process.stderr.write(`trajectory-tail: publishing failed (${error instanceof Error ? error.message : "unknown"})\n`);
    } finally {
      busy = false;
      wait = Math.max(PUBLISH_MS, 2 * (Date.now() - started));
    }
    if (again && !stopped) {
      again = false;
      timer ??= setTimeout(publish, wait);
    }
  };

  const stop = trace.listen(() => {
    timer ??= setTimeout(publish, wait);
  });
  return () => {
    stopped = true;
    stop();
    clearTimeout(timer);
  };
}

const TYPES: Record<string, string> = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html; charset=utf-8", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".wasm": "application/wasm" };

/** A file of `from` (the viewer's build, alto-ui's fonts) by its path there; nothing outside it. */
export function staticFile(name: string, from: string): Response {
  const path = join(from, name);
  if (!path.startsWith(`${from}/`) || !existsSync(path)) return new Response("Not found", { status: 404 });
  return new Response(readFileSync(path), { headers: { "content-type": TYPES[extname(path)] ?? "application/octet-stream", "cache-control": name === "index.html" ? "no-cache" : "max-age=31536000, immutable" } });
}

interface HostOptions {
  trace: Trace;
  /** The tailer's bearer token for POST /files. */
  token: string;
  /** The built viewer (viewer/dist), and alto-ui's fonts folder, which its CSS loads some faces from (/__alto/fonts). */
  viewer: string;
  fonts: string;
  /** Whole tool outputs by digest, and the chunk documents mounted: the publisher's, read by the routes and commands. */
  blobs: Map<string, string>;
  mounted: Set<string>;
}

const TraceHost = resource(({ trace, token, viewer, fonts, blobs, mounted }: HostOptions) => {
  const [state] = useStatewireState<State>(() => ({ info: null, tree: null, chunks: [], ingest: { bytes: 0, lines: 0, at: null } }));
  useEffect(() => publisher(trace, state, getStateHost(state)!, blobs, mounted), [trace, state, blobs, mounted]);

  const keysOf = (keys: unknown): [string, string][] => {
    if (!Array.isArray(keys) || !keys.every((k) => Array.isArray(k) && k.length === 2 && k.every((x) => typeof x === "string"))) throw new StatewireReject("keys: [trajectory id, chunk][]", { code: "bad-keys" });
    return keys as [string, string][];
  };
  const commands = useStatewireCommands<Commands>({
    include(keys) {
      for (const key of keysOf(keys)) {
        if (!mounted.has(key.join("\0"))) throw new StatewireReject("no such chunk", { code: "no-chunk" });
        this.attach.include("default", key);
      }
    },
    exclude(keys) {
      for (const key of keysOf(keys)) this.attach.exclude("default", key);
    },
  });

  const file = (name: string, from = viewer) => staticFile(name, from);
  const routes: StatewireHost.Route[] = [
    {
      method: "POST",
      path: "/files/:path/chunks",
      handler: async (request, { params }) => {
        if (request.headers.get("authorization") !== `Bearer ${token}`) return new Response(null, { status: 401 });
        const offset = Number(request.headers.get("offset"));
        if (!Number.isSafeInteger(offset) || offset < 0) return Response.json({ error: "offset" }, { status: 400 });
        const bytes = new Uint8Array(await request.arrayBuffer());
        try {
          const answer = trace.accept(params.path!, offset, bytes, { digest: request.headers.get("prefix-digest") ?? undefined, complete: request.headers.get("complete") === "1", restart: request.headers.get("restart") === "1" });
          return Response.json(answer.status === 200 ? { acked: answer.acked } : { expected: answer.expected, ...(answer.reason && { reason: answer.reason }) }, { status: answer.status });
        } catch {
          return Response.json({ error: "not-in-session" }, { status: 400 });
        }
      },
    },
    { method: "GET", path: "/files/:path/chunks", handler: (_, { params }) => Response.json({ acked: trace.acked(params.path!) }) },
    {
      method: "GET",
      path: "/blobs/:digest",
      handler: (_, { params }) => {
        const text = blobs.get(params.digest!);
        return text === undefined ? new Response("Not found", { status: 404 }) : new Response(text, { headers: { "content-type": "text/plain; charset=utf-8" } });
      },
    },
    { method: "GET", path: "/", handler: () => file("index.html") },
    { method: "GET", path: "/assets/:file", handler: (_, { params }) => file(join("assets", params.file!)) },
    { method: "GET", path: "/__alto/fonts/:file", handler: (_, { params }) => file(params.file!, fonts) },
  ];
  return { state, commands, routes };
});

export interface TraceHandler {
  /** Serves the trace's routes at the root (`/`, `/stream`, `/frames`, `/files/…`, `/blobs/…`, `/assets/…`). */
  handler: (request: Request) => Promise<Response>;
  /** The tailer's bearer token for POST /files. */
  token: string;
  close(): Promise<void>;
}

/** `trace`'s Statewire host as a fetch handler, for a server of one trace (`listen`) or of many (serve.ts). */
export function traceHandler(trace: Trace, { viewer, fonts, allowedOrigins }: { viewer: string; fonts: string; allowedOrigins: string[] }): TraceHandler {
  const token = randomBytes(24).toString("hex");
  const handler = serveHost(TraceHost({ trace, token, viewer, fonts, blobs: new Map(), mounted: new Set() }), { allowedOrigins });
  return { handler, token, close: () => handler.close() };
}

/** Only this machine's names for `port` pass (DNS rebinding), and only its own pages' origins. */
export function localOnly(port: number, handler: (request: Request) => Promise<Response>) {
  const origins = [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  return {
    origins,
    handler: async (request: Request) => {
      // Another site's page can name this port under its own hostname (DNS rebinding): only this machine's names pass.
      if (!hosts.has(request.headers.get("host") ?? "")) return new Response("Wrong host", { status: 421 });
      const origin = request.headers.get("origin");
      if (origin && !origins.includes(origin)) return new Response("Wrong origin", { status: 403 });
      return handler(request);
    },
  };
}

/** Bind first so the host check and every trace's origins use the port chosen for `--port 0`. */
export async function listenLocal(port: number, handler: (request: Request) => Promise<Response>) {
  const listening = await serve((request) => local.handler(request), { port, hostname: "127.0.0.1" });
  const local = localOnly(listening.port, handler);
  return { url: local.origins[0]!, origins: local.origins, close: listening.close };
}

export interface Listening {
  url: string;
  token: string;
  close(): Promise<void>;
}

/** Serves `trace` on 127.0.0.1:`port`. */
export async function listen(trace: Trace, { port, viewer, fonts }: { port: number; viewer: string; fonts: string }): Promise<Listening> {
  let served: TraceHandler;
  const listening = await listenLocal(port, (request) => served.handler(request));
  try {
    served = traceHandler(trace, { viewer, fonts, allowedOrigins: listening.origins });
  } catch (error) {
    await listening.close();
    throw error;
  }
  return {
    url: listening.url,
    token: served.token,
    close: async () => {
      await listening.close();
      await served.close();
    },
  };
}
