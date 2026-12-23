// Agent sessions (AgentSession, agent-session.ts): the pure parts. A session is one MCP server a person owns, at
// https://<shell origin>/agents/<id>/mcp. They connect any agent to it with Alto's OAuth (the session is the grant's
// resource), and open their files in it: each open file's own MCP server (alto.mcp, its /mcp) is relayed, its tools as
// <alias>.<tool> and its events into the session's one lane, so one cursor orders them all.

import { toBase64Url } from "../dashboard/src/lib/swbn/keys";

/** The `app` an OAuth code, refresh token or access token names for a session (oauth.ts formatSecret, the token's `app`): never a DID. */
export const SESSION_APP = "agent-session";

/** A session's id: "as_" and 16 random bytes. */
export const SESSION_ID = /^as_[A-Za-z0-9_-]{22}$/;

/**
 * The id an app knows session `id` by: the same for that app and session, another in every other app, so two apps in one
 * session can't tell it is one, nor that it is one person's (people.ts). `app`: the DID its data is kept by, as the
 * session names an open file's. Nobody finds `id` from it: that is 16 random bytes no app hears.
 */
export async function sessionIdIn(app: string, id: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`alto:app-session\n${app}\n${id}`)));
  return `as_${toBase64Url(digest.slice(0, 16))}`;
}

/** The session's MCP server's path on the shell's origin. */
export const sessionPath = (id: string) => `/agents/${id}/mcp`;

/**
 * The same session's MCP server for clients that read the tool list only once: two fixed tools, list and call, over
 * the same tools. Same grants and tokens: a token's resource and aud are always sessionPath's URL.
 */
export const STATIC_SUFFIX = "/static";

/** The session whose MCP server a path is (/agents/<id>/mcp, or its /static); undefined for anything else. */
export function sessionOfPath(pathname: string): string | undefined {
  const m = /^\/agents\/(as_[A-Za-z0-9_-]{22})\/mcp(?:\/static)?$/.exec(pathname);
  return m?.[1];
}

/** The session a resource URL on `origin` names (its MCP server's URL exactly); undefined for anything else. */
export function sessionOfResource(raw: unknown, origin: string): string | undefined {
  if (typeof raw !== "string" || raw.length > 512) return undefined;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return undefined;
  }
  if (u.origin !== origin || u.username || u.password || u.search || u.hash || raw.includes("?") || raw.includes("#")) return undefined;
  const id = sessionOfPath(u.pathname);
  return id && raw === `${origin}${sessionPath(id)}` ? id : undefined;
}

/**
 * Whether a verified file token is for session `id`'s MCP server on `origin`: issued here, for the session (not a
 * file), with the session's URL as its audience. A token for another session, or for a file, never is.
 */
export function sessionTokenFits(claims: { iss: string; app: string; lw: string; aud: string }, id: string, origin: string): boolean {
  return !!origin && claims.iss === origin && claims.app === SESSION_APP && claims.lw === id && claims.aud === `${origin}${sessionPath(id)}`;
}

/** Names no open file may take as its alias: the session's own tools and statewire's. */
export const RESERVED_ALIASES = new Set(["session", "files", "wait_for_events", "file"]);

/** An alias as a person may give one: lower-case letters, digits, "-" and "_", no dots (the first dot splits a tool's name). */
export const ALIAS = /^[a-z0-9][a-z0-9_-]{0,31}$/;

/** An alias from a file's name: slugged, at most 32 characters; "doc" when nothing usable is left (no Latin letter or digit), or the session has that name itself. */
export function aliasFrom(name: string): string {
  const s = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/, "");
  return s && ALIAS.test(s) && !RESERVED_ALIASES.has(s) ? s : "doc";
}

/** Why an alias can't be used ("" when it can), with `taken` the aliases open now. */
export function aliasRefusal(alias: unknown, taken: ReadonlySet<string>): string {
  if (typeof alias !== "string" || !ALIAS.test(alias)) return "An alias is 1 to 32 lower-case letters, digits, - and _, with no dots.";
  if (RESERVED_ALIASES.has(alias)) return `"${alias}" is the session's own.`;
  if (taken.has(alias)) return `"${alias}" is open in this session already.`;
  return "";
}

/** Splits a session tool name at its first dot: (alias, the file's tool). */
export function splitTool(name: string): { alias: string; tool: string } | undefined {
  const dot = name.indexOf(".");
  if (dot <= 0 || dot === name.length - 1) return undefined;
  return { alias: name.slice(0, dot), tool: name.slice(dot + 1) };
}

/** The session's own events (events/list), beside one <alias>.<event> per open file's event. */
export const SESSION_EVENTS: Record<string, string> = {
  "file.event": "Every open file's events, now and opened later: { file: <alias>, event, data }. _meta is the file event's own (a signature stays as signed) plus _meta[\"alto/source\"] = { file, event, aud }.",
  "session.file.opened": "A file was opened in the session: { file: <alias>, name, app, role, aud, by }. aud is the file's stable MCP URL, which its signed events name. by is who opened it: { kind: \"person\", name?: <their handle> } or { kind: \"agent\", name }. Its tools are <alias>.<tool>.",
  "session.file.closed": "A file was closed: { file: <alias> }. Its tools are gone and none of its events follow.",
  "session.ended": "The session ended: every grant on it is revoked and every file closed.",
  "session.message": "The person wrote to the session's agent from its page: { text }.",
  channel:
    "The session's channel, as its page picks it: session.message, session.file.opened and session.ended, and either every open file's events (file.event) or one open file's (<alias>.<event>). Each comes under its own name.",
  // No arguments in it: every agent in the session hears it, and arguments can hold private text (the owner's log has them).
  "session.called": "A call the session relayed, to a file or a connection: { id, at, file: <alias>, tool, by: { name, grant }, ok, ms }. Its arguments are in the owner's log only.",
};

/** A call log row's detail: the arguments as JSON cut to LOG_DETAIL_CHARS, then the error, if one. */
export const LOG_DETAIL_CHARS = 1000;
export function logDetail(args: unknown, error?: string): string {
  let json: string;
  try {
    json = JSON.stringify(args ?? {});
  } catch {
    json = "{}";
  }
  const cut = json.length > LOG_DETAIL_CHARS ? `${json.slice(0, LOG_DETAIL_CHARS)}…` : json;
  return error ? `${cut}\n${error.slice(0, 500)}` : cut;
}

/** One row of the session's lane, as kept. File events are kept once, as "file.event", with their alias and event. */
export interface LaneRow {
  seq: number;
  name: string;
  alias: string | null;
  event: string | null;
  data: string;
  meta: string | null;
  at: string;
}

/**
 * A lane row as the subscription `name` sees it, or undefined when it doesn't: "file.event" and the session's events
 * by their own name; a file's event also as <alias>.<event>, with the file's own data; "channel" as the session's
 * channel (some open files' aliases, or none: every file) passes it on under the row's own name.
 */
export function occurrenceFor(name: string, row: LaneRow, epoch: string, channel?: readonly string[]): { eventId: string; name: string; timestamp: string; data: unknown; _meta?: unknown } | undefined {
  // The channel: the person's messages, a file opened and the end always, then the session's files or the ones it names
  // (`channel`).
  if (name === "channel") {
    if (row.name === "session.message" || row.name === "session.file.opened" || row.name === "session.ended") return occurrenceFor(row.name, row, epoch);
    if (row.name !== "file.event" || row.alias === null) return undefined;
    if (channel === undefined) return occurrenceFor("file.event", row, epoch);
    return channel.includes(row.alias) ? occurrenceFor(`${row.alias}.${row.event}`, row, epoch) : undefined;
  }
  const meta = row.meta ? (JSON.parse(row.meta) as unknown) : undefined;
  const base = { eventId: `${epoch}.${row.seq}`, name, timestamp: row.at, ...(meta !== undefined ? { _meta: meta } : {}) };
  if (row.name === name) {
    const data = JSON.parse(row.data) as Record<string, unknown>;
    // A call's arguments (detail) are the owner's log's alone. Rows written before d8f6b0c0 still hold them: they are
    // left out as any row is served, whenever it was written.
    if (row.name === "session.called" && data && typeof data === "object") delete data.detail;
    return { ...base, data };
  }
  if (row.name === "file.event" && row.alias !== null && name === `${row.alias}.${row.event}`) return { ...base, data: (JSON.parse(row.data) as { data: unknown }).data };
  return undefined;
}

/** A cursor's seq in this session's lane (`<epoch>.<seq>`), or null when it isn't one of its cursors. */
export function seqOf(cursor: unknown, epoch: string): number | null {
  if (typeof cursor !== "string") return null;
  const dot = cursor.lastIndexOf(".");
  if (dot === -1 || cursor.slice(0, dot) !== epoch) return null;
  const seq = Number(cursor.slice(dot + 1));
  return Number.isSafeInteger(seq) && seq >= 0 ? seq : null;
}

/** One JSON-RPC answer from an MCP server's response body: plain JSON, or the message with `id` in an SSE stream. */
export function rpcAnswerOf(text: string, contentType: string | null, id: number | string): { result?: unknown; error?: { code?: number; message?: string } } | undefined {
  const messages: unknown[] = [];
  if ((contentType ?? "").includes("text/event-stream")) {
    for (const line of text.split(/\r?\n/)) {
      const m = /^data: ?(.*)$/.exec(line);
      if (!m) continue;
      try {
        messages.push(JSON.parse(m[1]!));
      } catch {
        // Not a message: skipped.
      }
    }
  } else {
    try {
      messages.push(JSON.parse(text));
    } catch {
      return undefined;
    }
  }
  for (const m of messages.flat()) {
    const msg = m as { id?: unknown; result?: unknown; error?: { code?: number; message?: string } } | null;
    if (msg && msg.id === id && ("result" in msg || "error" in msg)) return msg;
  }
  return undefined;
}

/** The MCP protocol versions the session speaks, newest first. */
export const MCP_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
