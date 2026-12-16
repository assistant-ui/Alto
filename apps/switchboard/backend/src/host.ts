// Switchboard's Statewire host: the file's state for the page, its commands, and its MCP server for agents, one
// instance, served by @assistant-ui/appos/statewire's statewireFile as the baseline app serves its own.
//
//   State     { connections: [{ slug, name, url?, host, connection?, status, error?, limit?, tools: [{ name, title?,
//               description?, on, off?, readOnly?, destructive? }], addedAt }], log: [{ id, kind, connection, name,
//               by, at, ok, ms, detail? }] }
//               newest log first; `url` and `detail` go to the owner alone (an address can carry its server's key, a
//               call's arguments and error anything the agent sent or the server said), and everyone gets its `host`; `connection` is the id of the appOS connection, never a key; `on` is whether
//               agents get the tool now, `off` that the owner turned it off, and readOnly and destructive are what
//               its server says of it (MCP's annotations), which nothing checks
//   Commands  add { name, url, connection? }      owner: a new connection; with its appOS connection, its tools are
//                                                 read at once, and without one it waits to be connected (or, with
//                                                 the name and URL of one, answers that one)
//             change { slug, url?, connection? }  owner: a new URL (which clears the appOS connection unless a new one
//                                                 comes) or a new appOS connection; answers `replaced`, the appOS
//                                                 connection it no longer uses, for the page to remove in appOS
//             remove { slug }                     owner; answers the appOS connection it used, for the same reason
//             refresh { slug }                    owner, editor: read the connection's tools again
//             call { connection, tool, arguments }   owner, editor: what `<connection>.<tool>` runs, for a tool that is on
//             setTool { connection, tool, on }    owner: turns one tool off for agents, or back on
//             setLimit { slug, limit }            owner: "read-only" gives agents only the connection's tools its
//                                                 server marks read-only; null, every tool not turned off
//                                                 (RFC-read-only-hints.md)
//   Tools     <connection>.<tool>            every tool of every connection that answered, as it describes itself,
//                                            that is on; owner and editors call them (through the file's appOS
//                                            connections), viewers don't
//             switchboard.connect { name, url }   owner: adds a connection that waits for the owner to connect it on
//                                            the page (keys and sign-ins never go through agents); the same name
//                                            and URL again answers the one it made
//             switchboard.connections        anyone: each connection's slug, name, host, status, error, limit and
//                                            the tools turned off, as the page shows them to anyone but the owner
//             switchboard.refresh { slug }   owner, editor: the page's refresh
//             wait_for_events                statewire's: waits for `called`
//   Events    called                         one call through the file, as the log has it without its detail
//                                            (every member's agents hear it)
//
// The catalog (each connection's tool list) lives in the file, so tools/list answers at once and a call reaches only
// the connection it names. A call's result passes through exactly as the connection answered it. appOS keeps each
// connection's key or sign-in and adds it to a request on the way to the connection's own server (upstream.ts): the
// file holds only the appOS connection's id. A file made when Switchboard kept keys itself loses them when it opens
// (store.ts): its connections wait to be connected again.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type AppOSClaims, type FileEvents, type Sql as FileSql } from "@assistant-ui/appos/statewire";
import { ANY, readFilter, StatewireReject, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { useEffect, useState } from "react";
import { tool, toolResult, useMcpEvent, useMcpServer, type StatewireMcp } from "statewire/mcp";
import { isOn, isReadOnly, LOG_DETAIL_CHARS, LOG_SHOWN, MAX_CONNECTIONS, parseConnectionUrl, slugFor, type Connection, type LogEntry, type Store } from "./store";
import { connectionFetch, mcpUpstream, NOT_CONNECTED, UpstreamError, type CallToolResult, type Connections, type Upstream } from "./upstream";

/**
 * A tool on the page, by name (its schema is the agents'): whether agents get it now (`on`), whether the owner turned it
 * off, and what its server says of it.
 */
export type ShownTool = { name: string; title?: string; description?: string; on: boolean; off?: true; readOnly?: true; destructive?: true };
/** A connection on the page: its address (`url`) on the owner's page alone, its host on everyone's. */
export type ShownConnection = Omit<Connection, "tools" | "url"> & { url?: string; host: string; tools: ShownTool[] };
/** A log entry on the page: its detail (the call's arguments, and its error) on the owner's page alone. */
export type ShownLogEntry = Omit<LogEntry, "detail"> & { detail?: string };
export type State = { connections: ShownConnection[]; log: ShownLogEntry[] };
export type Commands = {
  add(input: { name: string; url: string; connection?: string }): Promise<{ slug: string; tools: number; error?: string }>;
  change(input: { slug: string; url?: string; connection?: string }): Promise<{ slug: string; tools: number; error?: string; replaced?: string }>;
  remove(input: { slug: string }): { removed: string; connection?: string };
  refresh(input: { slug: string }): Promise<{ slug: string; tools: number; error?: string }>;
  /** One tool call, as an agent's `<connection>.<tool>` makes it: the connection's answer as it gave it. */
  call(input: { connection: string; tool: string; arguments?: Record<string, unknown> }): Promise<CallToolResult>;
  /** Turns one tool off for agents, or back on (the owner only). */
  setTool(input: { connection: string; tool: string; on: boolean }): { connection: string; tool: string; on: boolean };
  /** Limits a connection to the tools its server marks read-only, or lifts that (null; the owner only). */
  setLimit(input: { slug: string; limit: "read-only" | null }): { slug: string; limit: "read-only" | null };
};

/** Switchboard's own tools go under this name, which no connection takes. */
const RESERVED = "switchboard";
/** The longest name Switchboard takes. */
const MAX_NAME_CHARS = 60;
/** The longest appOS connection id Switchboard takes. */
const MAX_ID_CHARS = 200;
/** MCP's tool names: 1 to 128 of these. */
const TOOL_NAME = /^[A-Za-z0-9_.-]{1,128}$/;

/** The file as the host reads and writes it. Switchboard (index.ts) gives it. */
export interface SwitchboardFile {
  store: Store;
  /** The file's events (@assistant-ui/appos/statewire's fileEvents). */
  events: FileEvents;
  /** The LiveWorker's env.appos.connections, read on each use: ready once the first request arrives. */
  connections: () => Connections | undefined;
}

const isOwner = (claims: unknown) => ((claims as AppOSClaims | undefined)?.roles ?? []).includes("owner");

/**
 * The state as anyone but the owner gets it: no connection's address, and no call's detail. An address can carry its
 * server's key (a token in its path or query), which would let an editor or viewer call that server as the owner, past
 * the owner's switches and limits, and keep doing so after they lose access to the file. A call's arguments and error
 * can carry whatever the agent sent or the server answered.
 */
const OWNER_ONLY = readFilter([
  { path: ["connections", ANY], rule: () => ({ omit: ["url"] }) },
  { path: ["log", ANY], rule: () => ({ omit: ["detail"] }) },
]);

/** Why a connection can't be reached yet, when it has no appOS connection. */
const waiting = (c: Connection) => (c.connection ? undefined : NOT_CONNECTED);

/** The tool's name through Switchboard, or undefined when MCP's 128 characters can't hold it. */
const toolName = (slug: string, name: string) => (TOOL_NAME.test(`${slug}.${name}`) ? `${slug}.${name}` : undefined);

/** The tools of a connection that agents get (the catalog's): each name once, and only one that fits as `<slug>.<tool>`. */
const usable = <T extends { name: string }>(slug: string, tools: T[]) =>
  tools.filter((t, i) => toolName(slug, t.name) && tools.findIndex((o) => o.name === t.name) === i);

/** A connection without an appOS connection reads as an error, whatever was last read from it. `off`: the tools turned off. */
const shown = (c: Connection, off: ReadonlySet<string> | undefined): ShownConnection => ({
  ...c,
  host: new URL(c.url).host,
  ...(waiting(c) && { status: "error" as const, error: waiting(c) }),
  tools: usable(c.slug, c.tools).map((t) => ({
    name: t.name,
    ...(t.title && { title: t.title }),
    ...(t.description && { description: t.description.slice(0, 300) }),
    on: isOn(c, t, off?.has(t.name) === true),
    ...(off?.has(t.name) && { off: true as const }),
    ...(isReadOnly(t) && { readOnly: true as const }),
    ...(t.annotations?.destructiveHint === true && { destructive: true as const }),
  })),
});

const detailOf = (args: unknown, error?: string) => {
  const json = JSON.stringify(args ?? {}) ?? "{}";
  const cut = json.length > LOG_DETAIL_CHARS ? `${json.slice(0, LOG_DETAIL_CHARS)}…` : json;
  return error ? `${cut}\n${error.slice(0, 500)}` : cut;
};

const LOG_ENTRY = {
  type: "object",
  properties: {
    id: { type: "integer" },
    kind: { type: "string", enum: ["call"] },
    connection: { type: "string" },
    name: { type: "string" },
    by: { type: "string" },
    at: { type: "integer", description: "When (ms)." },
    ok: { type: "boolean" },
    ms: { type: "integer", description: "How long it took." },
  },
  required: ["id", "kind", "connection", "name", "by", "at", "ok", "ms"],
} as const;

const SwitchboardHost = resource((file: SwitchboardFile) => {
  const store = file.store;
  const connectionsShown = () => {
    const off = store.off();
    return store.connections().map((c) => shown(c, off.get(c.slug)));
  };
  const [state] = useStatewireState<State>(() => ({ connections: connectionsShown(), log: store.recent() }));
  // Set below, once the tools exist: the catalog changes outside render (a command, after a connection answers).
  let rebuild = () => {};
  const [upstreams] = useState(() => new Map<string, Upstream>());
  const upstreamOf = (c: Connection) => {
    const why = waiting(c);
    if (why) throw new UpstreamError(why, "unauthorized");
    let u = upstreams.get(c.slug);
    if (!u) {
      u = mcpUpstream({ url: c.url, fetch: connectionFetch(file.connections(), c.connection) });
      upstreams.set(c.slug, u);
    }
    return u;
  };
  const forget = async (slug: string) => {
    const u = upstreams.get(slug);
    upstreams.delete(slug);
    await u?.close();
  };
  const changed = () => {
    state.connections = connectionsShown();
    rebuild();
  };

  const called = useMcpEvent({ description: "A call through Switchboard: the connection, the tool, who and how it went.", payload: LOG_ENTRY });
  const { emit } = called;
  useEffect(() => file.events.attach({ called: emit }), [file, emit]);

  const record = (entry: Omit<LogEntry, "id">, by: StatewireHost.Caller | undefined) => {
    const logged = store.log(entry);
    state.log = [logged, ...state.log].slice(0, LOG_SHOWN);
    // Without its detail: an event can't be filtered per subscriber's role, and viewers' agents hear it too.
    const { detail: _, ...heard } = logged;
    file.events.emit("called", heard, by);
  };

  /**
   * Whether an answer from `u` still speaks for the connection: false once a change or removal replaced or forgot the
   * upstream it came from (its requests may still finish), so an old address or sign-in is never heard from again.
   */
  const current = (slug: string, u: Upstream | undefined) => upstreams.get(slug) === u;

  /**
   * A connection that failed through `u`: its error on the page and out of the catalog. The upstream stays, so a
   * refresh still running on it can store its answer: only a change or removal replaces it, and the upstream itself
   * retires a session that failed in transport.
   */
  const markFailed = (slug: string, error: string, u: Upstream | undefined) => {
    if (!current(slug, u)) return;
    store.read(slug, { error });
  };

  /**
   * Reads of each connection, by number: one started and one whose answer the catalog holds. Two windows can refresh
   * the same connection at once; an answer, good or failed, counts only when no read started after it has answered.
   */
  const [reads] = useState(() => ({ started: new Map<string, number>(), stored: new Map<string, number>() }));
  /** What the catalog holds for a connection, as a read answers it. */
  const held = (slug: string) => {
    const c = store.connections().find((x) => x.slug === slug);
    return c?.status === "ok" ? { slug, tools: usable(slug, c.tools).length } : { slug, tools: 0, ...(c?.error && { error: c.error }) };
  };

  /** Reads a connection's tools into the catalog; answers how many, or why not. */
  const read = async (slug: string) => {
    let u: Upstream | undefined;
    const n = (reads.started.get(slug) ?? 0) + 1;
    reads.started.set(slug, n);
    const latest = () => n > (reads.stored.get(slug) ?? 0);
    try {
      u = upstreamOf(connection(slug));
      const tools = await u.tools();
      if (!current(slug, u)) return { slug, tools: 0, error: "The connection changed while it was read." };
      if (!latest()) return held(slug);
      reads.stored.set(slug, n);
      store.read(slug, { tools });
      return { slug, tools: usable(slug, tools).length };
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      if (!latest()) return held(slug);
      if (current(slug, u)) reads.stored.set(slug, n);
      markFailed(slug, error, u);
      return { slug, tools: 0, error };
    } finally {
      changed();
    }
  };

  const ownerOnly = (ctx: StatewireHost.Ctx, what: string) => {
    if (!isOwner(ctx.caller.claims)) throw new StatewireReject(`Only the file's owner ${what}.`, { code: "forbidden" });
  };
  const connection = (slug: unknown) => {
    const c = typeof slug === "string" ? store.connections().find((x) => x.slug === slug) : undefined;
    if (!c) throw new StatewireReject("No such connection.", { code: "not-found" });
    return c;
  };
  const idOf = (id: unknown) => {
    if (id === undefined) return undefined;
    if (typeof id !== "string" || !id || id.length > MAX_ID_CHARS) throw new StatewireReject("A connection is the id appOS gave when it was connected.", { code: "bad-connection" });
    return id;
  };

  const commands = useStatewireCommands({
    async add(input: { name: string; url: string; connection?: string }) {
      ownerOnly(this, "adds connections");
      const name = typeof input?.name === "string" ? input.name.trim() : "";
      if (!name || [...name].length > MAX_NAME_CHARS) throw new StatewireReject(`Name it, in at most ${MAX_NAME_CHARS} characters.`, { code: "bad-name" });
      const url = parseConnectionUrl(input?.url);
      if (!url) throw new StatewireReject("The address is an https URL of an MCP server, such as https://mcp.example.com/mcp.", { code: "bad-url" });
      const id = idOf(input?.connection);
      const all = store.connections();
      // A retry (an agent's, after a timeout) answers the connection it made. One with its own appOS connection is new.
      const same = !id && all.find((c) => c.url === url && c.name === name);
      if (same) return held(same.slug);
      if (all.length >= MAX_CONNECTIONS) throw new StatewireReject(`A Switchboard holds at most ${MAX_CONNECTIONS} connections.`, { code: "full" });
      const slug = slugFor(name, new Set([...all.map((c) => c.slug), RESERVED]));
      store.add({ slug, name, url, ...(id && { connection: id }) });
      changed();
      return read(slug);
    },
    async change(input: { slug: string; url?: string; connection?: string }) {
      ownerOnly(this, "changes connections");
      const c = connection(input?.slug);
      const url = input?.url === undefined ? undefined : parseConnectionUrl(input.url);
      if (input?.url !== undefined && !url) throw new StatewireReject("The address is an https URL of an MCP server.", { code: "bad-url" });
      const id = idOf(input?.connection);
      if (url === undefined && id === undefined) throw new StatewireReject("Send a new address, a new connection, or both.", { code: "nothing" });
      const newUrl = url !== undefined && url !== c.url ? url : undefined;
      store.change(c.slug, { ...(newUrl && { url: newUrl }), ...(id && { connection: id }) });
      await forget(c.slug);
      const replaced = c.connection && (id ? id !== c.connection : newUrl) ? c.connection : undefined;
      return { ...(await read(c.slug)), ...(replaced && { replaced }) };
    },
    remove(input: { slug: string }) {
      ownerOnly(this, "removes connections");
      const c = connection(input?.slug);
      store.remove(c.slug);
      void forget(c.slug);
      changed();
      return { removed: c.slug, ...(c.connection && { connection: c.connection }) };
    },
    async call(input: { connection: string; tool: string; arguments?: Record<string, unknown> }) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors call tools through this Switchboard.", { code: "forbidden" });
      const c = connection(input?.connection);
      // Checked here too, not only in the catalog: a client may call a tool it listed before the owner changed it.
      const name = String(input?.tool);
      if (store.isOff(c.slug, name)) throw new StatewireReject(`${c.slug}.${name} is turned off in this Switchboard. Its owner can turn it on on Switchboard's page.`, { code: "off" });
      if (!isOn(c, c.tools.find((t) => t.name === name) ?? {}, false))
        throw new StatewireReject(`${c.slug} gives agents only the tools its server marks read-only, and ${name} isn't one.`, { code: "read-only" });
      const args = input?.arguments ?? {};
      const by = typeof this.caller.auth === "string" ? this.caller.auth : "unknown";
      const at = Date.now();
      let result: CallToolResult;
      let u: Upstream | undefined;
      try {
        u = upstreamOf(c);
        result = await u.call(String(input.tool), args);
      } catch (e) {
        const error = e instanceof UpstreamError ? e.message : `${c.name} failed: ${e instanceof Error ? e.message : String(e)}`;
        record({ kind: "call", connection: c.slug, name: String(input.tool), by, at, ok: false, ms: Date.now() - at, detail: detailOf(args, error) }, this.caller);
        // The server no longer takes the key or sign-in: the page says to connect it again, and its tools leave the
        // catalog (unless the connection was changed meanwhile, and the refusal was for its old address or sign-in).
        if (e instanceof UpstreamError && e.code === "unauthorized" && current(c.slug, u)) {
          markFailed(c.slug, e.message, u);
          changed();
        }
        throw new StatewireReject(error, { code: "connection" });
      }
      const failed = result.isError === true;
      const said = failed ? result.content?.map((b) => (b.type === "text" ? b.text : "")).join(" ") : undefined;
      record({ kind: "call", connection: c.slug, name: String(input.tool), by, at, ok: !failed, ms: Date.now() - at, detail: detailOf(args, said) }, this.caller);
      return result;
    },
    async refresh(input: { slug: string }) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors refresh connections.", { code: "forbidden" });
      return read(connection(input?.slug).slug);
    },
    setTool(input: { connection: string; tool: string; on: boolean }) {
      ownerOnly(this, "turns tools on and off");
      const c = connection(input?.connection);
      if (typeof input?.on !== "boolean") throw new StatewireReject("Send on: true or false.", { code: "bad-on" });
      const t = usable(c.slug, c.tools).find((x) => x.name === input?.tool);
      if (!t) throw new StatewireReject(`${c.name} has no tool named ${String(input?.tool)}. Refresh the connection to read its tools again.`, { code: "not-found" });
      store.setOff(c.slug, t.name, !input.on);
      changed();
      return { connection: c.slug, tool: t.name, on: input.on };
    },
    setLimit(input: { slug: string; limit: "read-only" | null }) {
      ownerOnly(this, "limits connections");
      const c = connection(input?.slug);
      if (input?.limit !== "read-only" && input?.limit !== null) throw new StatewireReject('Send limit: "read-only", or null for no limit.', { code: "bad-limit" });
      store.setLimit(c.slug, input.limit ?? undefined);
      changed();
      return { slug: c.slug, limit: input.limit };
    },
  });

  // Every tool of every connection that answered, as `<connection>.<tool>`, in one object the MCP server reads on each
  // request: rebuilt in place whenever the catalog changes, so a tools/list right after a command already has it.
  const [tools] = useState(() => ({}) as Record<string, StatewireMcp.McpTool>);
  rebuild = () => {
    for (const name of Object.keys(tools)) if (!name.startsWith(`${RESERVED}.`)) delete tools[name];
    const off = store.off();
    for (const c of store.connections()) {
      if (c.status !== "ok" || waiting(c)) continue;
      for (const t of c.tools) {
        const name = toolName(c.slug, t.name);
        if (!name || name in tools || !isOn(c, t, off.get(c.slug)?.has(t.name) === true)) continue;
        tools[name] = tool({
          ...(t.title && { title: t.title }),
          description: `[${c.slug}] ${t.description ?? ""}`.trim(),
          parameters: (t.inputSchema?.type === "object" ? t.inputSchema : { type: "object", properties: {} }) as { type: "object" },
          ...(t.outputSchema && { outputSchema: t.outputSchema }),
          ...(t.annotations && { annotations: t.annotations }),
          // Through the command, run as the MCP request's caller, so it knows who calls.
          execute: async (args: Record<string, unknown>, { caller }: StatewireMcp.Context) =>
            passThrough(await commands.as(caller).call({ connection: c.slug, tool: t.name, arguments: args })),
        });
      }
    }
    tools[`${RESERVED}.connect`] ??= tool({
      description:
        "Adds a connection to this Switchboard: a remote MCP server by its https URL (the file's owner only). Its tools then list as <connection>.<tool>; your MCP client may need to reconnect to see them. The connection then waits: the owner connects it on Switchboard's page in appOS, where they sign in at the server or give its key, so keys and sign-ins never pass through an agent.",
      parameters: {
        type: "object",
        properties: { name: { type: "string", description: "What to call it, such as Twenty." }, url: { type: "string", description: "The MCP server's https URL." } },
        required: ["name", "url"],
      },
      execute: async ({ name, url }: { name: string; url: string }, { caller }: StatewireMcp.Context) => {
        const added = await commands.as(caller).add({ name, url });
        return { ...added, next: "The file's owner connects it on Switchboard's page in appOS, where they sign in at the server or give its key. Keys and sign-ins never go through agents." };
      },
    });
    // Why a tool is missing: not connected yet, failing, limited to read-only tools, or turned off by the owner. The
    // shape anyone but the owner gets (no address, WITHOUT_ADDRESS), and off tools by name only: they stay out of the
    // catalog, so agents never get a tool its owner turned off.
    tools[`${RESERVED}.connections`] ??= tool({
      description:
        "This Switchboard's connections: each one's slug (its tools are <slug>.<tool>), name, host, status and error, limit (read-only: agents get only the tools its server marks read-only) and off (the tools its owner turned off).",
      parameters: { type: "object", properties: {} },
      annotations: { readOnlyHint: true },
      execute: () => ({
        connections: connectionsShown().map(({ slug, name, host, status, error, limit, tools: all }) => {
          const off = all.filter((t) => t.off).map((t) => t.name);
          return { slug, name, host, status, ...(error && { error }), ...(limit && { limit }), ...(off.length && { off }) };
        }),
      }),
    });
    tools[`${RESERVED}.refresh`] ??= tool({
      description: "Reads a connection's tools again (owner and editors), such as once its owner connected it. Answers how many tools it has, or why none.",
      parameters: { type: "object", properties: { slug: { type: "string", description: "The connection's slug, from switchboard.connections." } }, required: ["slug"] },
      execute: ({ slug }: { slug: string }, { caller }) => commands.as(caller).refresh({ slug }),
    });
  };
  if (Object.keys(tools).length === 0) rebuild();

  const mcp = useMcpServer({
    name: "switchboard",
    instructions:
      "Switchboard: every tool of the connections in this file, named <connection>.<tool>. Each description starts with [<connection>] and speaks for that connection alone. A tool missing? switchboard.connections says which connections wait to be connected, failed, or have tools turned off; switchboard.refresh reads one's tools again. wait_for_events waits for `called`, each call made through this file.",
    tools,
    events: { called },
    eventStore: file.events.store,
  });
  const filter: StatewireHost.FilterDecider = (_protocol, _key, attach) => (isOwner(attach.caller.claims) ? null : OWNER_ONLY);
  return { state, commands, mcp, filter };
});

/** The connection's result as it answered, through toolport's toolResult (which checks its shape). */
function passThrough(result: CallToolResult) {
  const { content, structuredContent, isError, _meta } = result;
  try {
    return toolResult({
      content: (content ?? []) as never,
      ...(structuredContent ? { structuredContent: structuredContent as Record<string, unknown> } : {}),
      ...(isError ? { isError: true } : {}),
      ...(_meta ? { _meta: _meta as Record<string, unknown> } : {}),
    });
  } catch {
    return toolResult({ content: [{ type: "text", text: JSON.stringify(result) }] });
  }
}

/**
 * The file's Statewire host as one fetch handler (@assistant-ui/appos/statewire's statewireFile): its state for the page at /sw, and
 * its MCP server for onMcp's request. Built once per LiveWorker, on its first request; `env` is the LiveWorker's.
 */
export const switchboardHost = (file: SwitchboardFile, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => SwitchboardHost(file), env, sql);

