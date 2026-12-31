// Tracelake's Statewire host: the file's sessions for the page, live as imports land, and its MCP server for agents,
// one instance, served by @alto-os/sdk/statewire's statewireFile (tracelakeHost). The sessions live in the file's
// SQLite (store.ts); the state is read from there when the host is built and kept in step as appends change a session
// and deletes take one away.
//
//   State   { sessions: Session[], stored, blobs }   newest activity first; what the blobs take, and how many
//   Tools   sessions { limit? }                      anyone on the file: the sessions, newest activity first
//           session { machine, agent, session,       anyone on the file: one session as the page reads it, a
//                     from?, limit? }                trajectory document (read.ts) with its steps from `from`, at most `limit`
//                                                    and about STEP_CHARS of them; sub-agents' logs read only when
//                                                    the window gets past the session's own steps. A viewer's is
//                                                    redacted (redact.ts), as on the page
//
// The bytes don't go through Statewire: the CLI appends them, and the page reads them, through the LiveWorker's own
// routes (index.ts). The session tool reads them from the blobs itself, so an agent gets the document, not zstd.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { StatewireReject, useStatewireCommands, useStatewireState } from "statewire/host";
import { useEffect } from "react";
import { tool, useMcpServer } from "statewire/mcp";
import { rolesOf } from "../../../shared/mcp.ts";
import { rawText, sessionFiles } from "../../shared/read";
import { redacted } from "./redact";
import type { Converter } from "@assistant-ui/trajectory/convert";
import type { Blobs, Part, Session, Store } from "./store";

export type State = { sessions: Session[]; stored: number; blobs: number };
export type Commands = Record<string, never>;

/** The file as the host reads it. Tracelake (index.ts) gives it. */
interface TracelakeFile {
  store: Store;
  /** env.alto.blobs, read when a tool needs it: it throws a Refusal on a host that keeps none. */
  blobs(): Blobs;
}

const same = (a: Session, b: Session) => a.machine === b.machine && a.agent === b.agent && a.session === b.session;
/** A session's last activity as a time, for ordering: rows written before times were stored in UTC may use offsets. */
const lastTime = (s: Session) => (s.last === undefined ? -Infinity : Date.parse(s.last) || -Infinity);
/** A session's trajectory document, as its converter makes it. */
type TrajectoriesDocument = ReturnType<Converter["convert"]>;
/** The session tool's window when it names none: a Claude Code step can carry a long tool output. */
const STEPS = 50;
/** The steps' JSON one session answer holds at most (past its first step), so it fits an MCP client's result. */
const STEP_CHARS = 80_000;
/** The raw bytes one session call reads at most: converting 24 MB of a Claude Code log took about 65 MB of heap besides its text, against a LiveWorker's 128 MB. */
const MAX_READ = 16 * 1024 * 1024;

/**
 * The steps from `from` on, counted across the document's trajectories in order, until `limit` of them or STEP_CHARS
 * of their JSON (always at least one), and the trajectories they are in. `full` when it stopped on either.
 */
function windowOf(document: TrajectoriesDocument, from: number, limit: number) {
  let skip = from;
  let taken = 0;
  let chars = 0;
  let full = false;
  const trajectories: TrajectoriesDocument["trajectories"] = [];
  for (const t of document.trajectories) {
    const steps: typeof t.steps = [];
    for (const step of full ? [] : t.steps.slice(skip)) {
      const n = JSON.stringify(step).length;
      if (taken && chars + n > STEP_CHARS) {
        full = true;
        break;
      }
      steps.push(step);
      chars += n;
      if (++taken === limit) {
        full = true;
        break;
      }
    }
    skip = Math.max(0, skip - t.steps.length);
    if (steps.length) trajectories.push({ ...t, steps });
  }
  return { document: { ...document, trajectories }, taken, full };
}

const TracelakeHost = resource((file: TracelakeFile) => {
  const [state] = useStatewireState<State>(() => ({ sessions: file.store.sessions(), ...file.store.usage() }));
  useEffect(
    () =>
      file.store.listen((s, deleted) => {
        const i = state.sessions.findIndex((x) => same(x, s));
        if (i >= 0) state.sessions.splice(i, 1);
        const usage = file.store.usage();
        state.stored = usage.stored;
        state.blobs = usage.blobs;
        if (deleted) return;
        const at = state.sessions.findIndex((x) => lastTime(x) <= lastTime(s));
        state.sessions.splice(at === -1 ? state.sessions.length : at, 0, s);
      }),
    [file, state],
  );
  const commands = useStatewireCommands({});

  const mcp = useMcpServer({
    name: "tracelake",
    instructions:
      "Coding agents' sessions (Claude Code, Antigravity CLI), imported raw by the tracelake CLI. sessions lists them, newest activity first: machine, agent, session id, the folder it ran in, title, model, first and last activity, tokens and size. session reads one as a trajectory document, a window of its steps at a time.",
    tools: {
      sessions: tool({
        description: "The sessions, newest activity first, from `from` on, at most limit. more: older ones are left out, read again from next. total: how many the file has.",
        parameters: { type: "object", properties: { from: { type: "integer", minimum: 0, description: "Sessions to skip (0 unless given)." }, limit: { type: "integer", minimum: 1, maximum: 1000, description: "At most this many (100 unless given)." } } },
        annotations: { readOnlyHint: true },
        execute: ({ from = 0, limit = 100 }) => {
          const more = state.sessions.length > from + limit;
          return { sessions: state.sessions.slice(from, from + limit), more, ...(more && { next: from + limit }), total: state.sessions.length, stored: state.stored, blobs: state.blobs };
        },
      }),
      session: tool({
        description: `One session as a trajectory document (@assistant-ui/trajectory's format): its own trajectory, then its sub-agents'. Steps are counted across them in that order; the answer holds steps from \`from\` on, at most \`limit\` and about ${STEP_CHARS / 1000} KB of them, and only the trajectories they are in. more: read again from next. total: all its steps, when the answer read every log. redacted: you are a viewer of the file, so secrets and personal details are placeholders ([secret:github-token]).`,
        parameters: {
          type: "object",
          properties: {
            machine: { type: "string" },
            agent: { type: "string" },
            session: { type: "string", description: "Its id, as sessions lists it." },
            from: { type: "integer", minimum: 0, description: "Steps to skip (0 unless given)." },
            limit: { type: "integer", minimum: 1, maximum: 500, description: `At most this many steps (${STEPS} unless given).` },
          },
          required: ["machine", "agent", "session"],
        },
        annotations: { readOnlyHint: true },
        execute: async ({ machine, agent, session, from = 0, limit = STEPS }, { caller }) => {
          // The page's rule (index.ts's /api/raw): the owner and editors read it raw, a viewer redacted.
          const viewer = !canWrite(rolesOf(caller));
          const files = sessionFiles(agent, file.store.parts(machine, agent, session));
          if (!files || !(files.first.length + files.later.length)) throw new StatewireReject(`No session ${session} from ${agent} on ${machine}.`, { code: "not-found" });
          const blobs = file.blobs();
          const texts = new Map<string, string>();
          let read = 0;
          const readAll = async (parts: Part[]) => {
            read += parts.reduce((n, p) => n + p.size, 0);
            if (read > MAX_READ) throw new StatewireReject(`This session is too big to read here (over ${MAX_READ / 1024 / 1024} MB). Open it on the page.`, { code: "too-big" });
            for (const part of parts) {
              const blob = await blobs.get(part.key);
              if (!blob) throw new StatewireReject(`${part.path} is missing from the file.`, { code: "not-found" });
              texts.set(part.path, rawText(new Uint8Array(await new Response(blob.body).arrayBuffer())));
            }
          };
          // The session's own log first, as the page reads it; its sub-agents' logs only when the window gets past it.
          await readAll(files.first);
          let document = files.converter.convert(texts);
          let w = windowOf(document, from, limit);
          if (!w.full && files.later.length) {
            await readAll(files.later);
            document = files.converter.convert(texts);
            w = windowOf(document, from, limit);
          }
          const every = !files.later.length || texts.has(files.later[0]!.path);
          const total = every ? document.trajectories.reduce((n, t) => n + t.steps.length, 0) : undefined;
          const more = total === undefined || from + w.taken < total;
          return { document: viewer ? redacted(w.document) : w.document, ...(viewer && { redacted: true }), more, ...(more && { next: from + w.taken }), ...(total !== undefined && { total }) };
        },
      }),
    },
  });
  return { state, commands, mcp };
});

/**
 * The file's Statewire host as one fetch handler (@alto-os/sdk/statewire's statewireFile): its state for the page at /sw, and
 * its MCP server for onMcp's request. Built once per LiveWorker, on its first request; `env` is the LiveWorker's.
 */
export const tracelakeHost = (file: TracelakeFile, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => TracelakeHost(file), env, sql);
