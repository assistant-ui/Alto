// A session read as a trajectory, the same way for the page (src/viewer.tsx) and for agents (host.ts's session tool): which of
// its raw files the agent's converter reads, in what order, and each one's text from the zstd frames its blob holds.
import { converters, type Converter } from "@assistant-ui/trajectory/convert";
import { decompress } from "fzstd";
import type { Part } from "../backend/src/store";
import { fromTable } from "alto-ui/from-table";

const decoder = new TextDecoder();

/** One raw file's text: its blob's frames, decompressed. */
export const rawText = (bytes: Uint8Array): string => decoder.decode(decompress(bytes));

/** An agent's SQLite store (Antigravity's conversations/<id>.db and its -wal): binary, and no converter reads it. */
export const isDatabase = (path: string): boolean => /\.db(-wal)?$/.test(path);

/**
 * The agent's converter and the session's files it reads: `first` its own log and every part that isn't another log,
 * `later` its sub-agents' logs, which can be most of a long session's bytes. Databases (an agent's SQLite store) are
 * left out: no converter reads them. Undefined for an agent with no converter.
 */
export function sessionFiles(agent: string, parts: Part[]): { converter: Converter; first: Part[]; later: Part[] } | undefined {
  const converter = fromTable(converters, agent);
  if (!converter) return undefined;
  const wanted = parts.filter((p) => converter.roleOf(p.path) && !isDatabase(p.path));
  const isLater = (p: Part) => converter.roleOf(p.path)!.role === "part" && converter.roleOf(p.path)!.log;
  return { converter, first: wanted.filter((p) => !isLater(p)), later: wanted.filter(isLater) };
}

/** A session's last activity as a time, for ordering: rows written before times were stored in UTC may use offsets. */
const lastTime = (s: { last?: string }) => (s.last === undefined ? -Infinity : Date.parse(s.last) || -Infinity);
/** The sessions, newest activity first; those without a time last. */
export const newestFirst = <S extends { last?: string }>(sessions: readonly S[]) => [...sessions].sort((a, b) => lastTime(b) - lastTime(a) || 0);
