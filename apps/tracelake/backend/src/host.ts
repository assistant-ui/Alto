// Tracelake's Statewire host: the file's sessions for the page, live as imports land, and its MCP server for agents,
// one instance, served by @assistant-ui/appos/statewire's statewireFile (tracelakeHost). The sessions live in the file's
// SQLite (store.ts); the state is read from there when the host is built and kept in step as appends change a session
// and deletes take one away.
//
//   State   { sessions: Session[], stored, blobs }   newest activity first; what the blobs take, and how many
//   Tools   sessions { limit? }                      anyone on the file: the sessions, newest activity first
//
// The bytes don't go through Statewire: the CLI appends them, and the page reads them, through the LiveWorker's own
// routes (index.ts).
import { resource } from "@assistant-ui/tap";
import { statewireFile, type Sql as FileSql } from "@assistant-ui/appos/statewire";
import { useStatewireCommands, useStatewireState } from "statewire/host";
import { useEffect } from "react";
import { tool, useMcpServer } from "statewire/mcp";
import type { Session, Store } from "./store";

export type State = { sessions: Session[]; stored: number; blobs: number };
export type Commands = Record<string, never>;

/** The file as the host reads it. Tracelake (index.ts) gives it. */
interface TracelakeFile {
  store: Store;
}

const same = (a: Session, b: Session) => a.machine === b.machine && a.agent === b.agent && a.session === b.session;
/** A session's last activity as a time, for ordering: rows written before times were stored in UTC may use offsets. */
const lastTime = (s: Session) => (s.last === undefined ? -Infinity : Date.parse(s.last) || -Infinity);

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
      "Coding agents' sessions (Claude Code, Antigravity CLI), imported raw by the tracelake CLI. sessions lists them, newest activity first: machine, agent, session id, the folder it ran in, title, model, first and last activity, tokens and size.",
    tools: {
      sessions: tool({
        description: "The sessions, newest activity first.",
        parameters: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 1000, description: "At most this many (100 unless given)." } } },
        annotations: { readOnlyHint: true },
        execute: ({ limit }) => ({ sessions: state.sessions.slice(0, typeof limit === "number" ? limit : 100), stored: state.stored, blobs: state.blobs }),
      }),
    },
  });
  return { state, commands, mcp };
});

/**
 * The file's Statewire host as one fetch handler (@assistant-ui/appos/statewire's statewireFile): its state for the page at /sw, and
 * its MCP server for onMcp's request. Built once per LiveWorker, on its first request; `env` is the LiveWorker's.
 */
export const tracelakeHost = (file: TracelakeFile, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => TracelakeHost(file), env, sql);
