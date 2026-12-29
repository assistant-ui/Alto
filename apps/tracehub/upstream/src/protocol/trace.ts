// A copy of assistant-ui/tracehub src/protocol/trace.ts at e5ddbad8f94445b78a6d579c72264dc815c64c68: change it there, then pnpm tracehub:sync.
import { harnessEvent } from "./harness.js";
import { AGENTS, type Agent } from "./session-ref.js";

// What the CLI uploads for one session at one commit. The Tracehub API
// validates it with the parsers below; the CLI builds it in src/trace.

// A system message is one the agent's harness wrote into the user's side
// (src/protocol/harness.ts): a CI event, a hook's feedback.
export interface Message {
  role: "user" | "agent" | "system";
  at: string;
  text: string;
  // The API emptied the text because it looks sensitive.
  withheld?: true;
  // The text in English, when it is in another language (set on read).
  translation?: { from: string; text: string };
}

// What a turn did to one file: lines its edits added and removed.
export interface FileChange {
  path: string;
  added: number;
  removed: number;
}

// A turn starts at a user prompt (in a run: at the prompt its parent gave
// it) and holds the replies and the steering messages that follow it.
export interface Turn {
  at: string;
  messages: Message[];
  changes: FileChange[];
  runs: Run[];
}

// A subagent a turn launched, with its own turns.
export interface Run {
  label: string;
  agent?: Agent;
  turns: Turn[];
}

// path -> line hash -> turn path ("3", "3.0.1"), for the lines a commit adds.
export type Sourcemap = Record<string, Record<string, string>>;

export interface TraceUpload {
  agent: Agent;
  title?: string;
  model?: string;
  // When the commit was made.
  committedAt: string;
  turns: Turn[];
  sourcemap: Sourcemap;
}

// FNV-1a 64 of the trimmed line, as 16 hex characters; blank lines have none.
export function lineHash(line: string): string | undefined {
  const text = line.trim();
  if (!text) return undefined;
  let hash = 0xcbf29ce484222325n;
  const bytes = new TextEncoder().encode(text);
  for (const byte of bytes) {
    hash ^= BigInt(byte);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, "0");
}

const TURN_PATH = /^\d+(?:\.\d+\.\d+)*$/;

const MAX_TEXT = 32_000;
const MAX_PATH = 1000;
const MAX_DEPTH = 4;

const isString = (value: unknown): value is string => typeof value === "string";
const isTime = (value: unknown): value is string =>
  isString(value) && !Number.isNaN(Date.parse(value));
const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function parseMessage(raw: unknown): Message | undefined {
  if (!isObject(raw)) return undefined;
  const { role, at, text } = raw;
  if (
    (role !== "user" && role !== "agent" && role !== "system") ||
    !isTime(at) ||
    !isString(text)
  )
    return undefined;
  return { role, at, text: text.slice(0, MAX_TEXT) };
}

// The turns with each user message the harness wrote as the system's, for
// traces uploaded before the CLI told them apart.
export function withSystemMessages(turns: Turn[]): Turn[] {
  return turns.map((turn) => ({
    ...turn,
    messages: turn.messages.map((m) =>
      m.role === "user" && harnessEvent(m.text)
        ? { ...m, role: "system" as const }
        : m,
    ),
    runs: turn.runs.map((run) => ({
      ...run,
      turns: withSystemMessages(run.turns),
    })),
  }));
}

function parseChange(raw: unknown): FileChange | undefined {
  if (!isObject(raw)) return undefined;
  const { path, added, removed } = raw;
  if (!isString(path) || !path || path.length > MAX_PATH) return undefined;
  if (!isCount(added) || !isCount(removed)) return undefined;
  return { path, added, removed };
}

function all<T>(raw: unknown, parse: (item: unknown) => T | undefined) {
  if (!Array.isArray(raw)) return undefined;
  const parsed = raw.map(parse);
  return parsed.every((item) => item !== undefined)
    ? (parsed as T[])
    : undefined;
}

function parseTurn(raw: unknown, depth: number): Turn | undefined {
  if (!isObject(raw) || !isTime(raw["at"])) return undefined;
  const messages = all(raw["messages"], parseMessage);
  const changes = all(raw["changes"], parseChange);
  const runs =
    depth < MAX_DEPTH ? all(raw["runs"], (r) => parseRun(r, depth + 1)) : [];
  if (!messages || !changes || !runs) return undefined;
  return { at: raw["at"], messages, changes, runs };
}

function parseRun(raw: unknown, depth: number): Run | undefined {
  if (!isObject(raw) || !isString(raw["label"])) return undefined;
  const turns = all(raw["turns"], (t) => parseTurn(t, depth));
  const agent = raw["agent"] as Agent;
  return turns
    ? {
        label: raw["label"].slice(0, 200),
        turns,
        ...(AGENTS.includes(agent) ? { agent } : {}),
      }
    : undefined;
}

function parseSourcemap(raw: unknown): Sourcemap | undefined {
  if (!isObject(raw)) return undefined;
  const map: Sourcemap = {};
  for (const [path, lines] of Object.entries(raw)) {
    if (!path || path.length > MAX_PATH || !isObject(lines)) return undefined;
    const entries: Record<string, string> = {};
    for (const [hash, turn] of Object.entries(lines)) {
      if (!/^[0-9a-f]{16}$/.test(hash)) return undefined;
      if (!isString(turn) || !TURN_PATH.test(turn)) return undefined;
      entries[hash] = turn;
    }
    map[path] = entries;
  }
  return map;
}

export function parseTraceUpload(raw: unknown): TraceUpload | undefined {
  if (!isObject(raw)) return undefined;
  const { agent, title, model, committedAt } = raw;
  if (!AGENTS.includes(agent as Agent) || !isTime(committedAt))
    return undefined;
  if (title !== undefined && !isString(title)) return undefined;
  if (model !== undefined && !isString(model)) return undefined;
  const turns = all(raw["turns"], (t) => parseTurn(t, 0));
  const sourcemap = parseSourcemap(raw["sourcemap"]);
  if (!turns || !sourcemap) return undefined;
  return {
    agent: agent as Agent,
    ...(title ? { title: title.slice(0, 200) } : {}),
    ...(model ? { model: model.slice(0, 100) } : {}),
    committedAt,
    turns,
    sourcemap,
  };
}
