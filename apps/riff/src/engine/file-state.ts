// A recording's state as its file keeps it (backend/index.ts): items, each a JSON text cut into parts under the 1 MB a
// request carries. "line:<i>" is transcript line i, "run:<id>" an agent run, "head" the rest (the map and settings).
// A save sends only the items that changed since the last one, in batches that each fit in a request.
import type { SessionState } from "@shared/protocol";
import { PART_BYTES, splitParts } from "./parts.ts";

export type Op = { t: "put"; key: string; part: number; parts: number; text: string } | { t: "lines"; n: number } | { t: "runs"; ids: string[] };

/** The items of a state, by key, as JSON texts; and the order of its lines and runs. */
export type Items = { items: Map<string, string>; lines: number; runs: string[] };

export function toItems(state: SessionState): Items {
  const { transcript, runs, ...head } = state;
  const items = new Map<string, string>([["head", JSON.stringify(head)]]);
  transcript.forEach((line, i) => items.set(`line:${i}`, JSON.stringify(line)));
  for (const run of runs) items.set(`run:${run.id}`, JSON.stringify(run));
  return { items, lines: transcript.length, runs: runs.map((r) => r.id) };
}

export function fromItems({ items, lines, runs }: Items): SessionState {
  const head = JSON.parse(items.get("head") ?? "{}") as Omit<SessionState, "transcript" | "runs">;
  const transcript = Array.from({ length: lines }, (_, i) => items.get(`line:${i}`)).filter((t): t is string => t !== undefined).map((t) => JSON.parse(t));
  return { ...head, transcript, runs: runs.map((id) => items.get(`run:${id}`)).filter((t): t is string => t !== undefined).map((t) => JSON.parse(t)) };
}

/** What changed from `last` (what the file has; none: nothing) to `next`. */
export function diff(last: Items | undefined, next: Items): Op[] {
  const ops: Op[] = [];
  for (const [key, text] of next.items) {
    if (last?.items.get(key) === text) continue;
    const parts = splitParts(text);
    parts.forEach((part, i) => ops.push({ t: "put", key, part: i, parts: parts.length, text: part }));
  }
  if (last?.lines !== next.lines) ops.push({ t: "lines", n: next.lines });
  if (!last || last.runs.join("\n") !== next.runs.join("\n")) ops.push({ t: "runs", ids: next.runs });
  return ops;
}

const encoder = new TextEncoder();
/** `ops` in batches whose JSON is at most `max` bytes each (one op is at most PART_BYTES of text, and its fields). */
export function batches(ops: Op[], max = PART_BYTES + 4_096): Op[][] {
  const out: Op[][] = [];
  let batch: Op[] = [];
  let bytes = 2;
  for (const op of ops) {
    const size = encoder.encode(JSON.stringify(op)).length + 1;
    if (batch.length && bytes + size > max) {
      out.push(batch);
      batch = [];
      bytes = 2;
    }
    batch.push(op);
    bytes += size;
  }
  if (batch.length) out.push(batch);
  return out;
}

/** The items from the parts the file answers ([key, part, text], in key and part order). */
export function assemble(parts: [string, number, string][], lines: number, runs: string[]): Items {
  const texts = new Map<string, string[]>();
  for (const [key, part, text] of parts) (texts.get(key) ?? texts.set(key, []).get(key)!)[part] = text;
  return { items: new Map([...texts].map(([key, p]) => [key, p.join("")])), lines, runs };
}
