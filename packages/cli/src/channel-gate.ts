/**
 * The owner's words first (LIFE-3889: Simon, Dec 18, "Yes, yours first"). Claude Code queues what a channel pushes while
 * its session is busy (a tool runs, or something already waits) and hands the queue over at the session's next step, in
 * the order it came: an owner's message queued behind Bosun alerts and outcomes waited its turn. So while the session is
 * busy, the channel holds the other events itself and pushes the owner's words (`Brief.owner`) at once; the rest follow,
 * in their order, as soon as it isn't busy (one step later than they would have reached it). Each goes out once.
 *
 * - Busy, as the session's transcript says (Claude Code writes each queue change and tool call there at once): a
 *   message waits in its queue (an `enqueue` not yet taken by a `dequeue` or `remove`), or a tool runs (a `tool_use`
 *   with no `tool_result` yet), but for nomOS's `wait` tool, which ends as soon as anything is queued.
 * - It errs towards sending: no transcript to read is never busy; a turn's end (`turn_duration`) clears what it
 *   counted; an event held HOLD_MAX_MS goes out with everything held before it; and a channel that stops sends what
 *   it holds (as the stream's lines it was handed go out today before it ends).
 */
import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";

/** An event held this long goes out whatever the transcript says: a count gone wrong never keeps it. */
export const HOLD_MAX_MS = 10 * 60_000;
/** How often held events look whether the session is still busy. */
export const GATE_POLL_MS = 250;
/** nomOS's `wait` tool: waiting in it isn't busy, since anything queued ends it. */
const WAIT_TOOL = /^mcp__.*nomos.*__wait$/;
const CHUNK = 4 * 1024 * 1024;

/** The session's transcript: CLAUDE_CODE_SESSION_ID's file under CLAUDE_CONFIG_DIR's projects, if there is one. */
export function transcriptOf(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const session = env.CLAUDE_CODE_SESSION_ID;
  const projects = join(env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects");
  if (!session) return undefined;
  try {
    for (const dir of readdirSync(projects)) if (existsSync(join(projects, dir, `${session}.jsonl`))) return join(projects, dir, `${session}.jsonl`);
  } catch {}
  return undefined;
}

const size = (file: string | undefined) => {
  try {
    return file ? statSync(file).size : 0;
  } catch {
    return 0;
  }
};

/** Whether the session is busy, read from its transcript as it grows (from where it ended when first asked: idle then). */
export function sessionWatch(transcript: () => string | undefined) {
  let file: string | undefined;
  let offset = 0;
  let rest = "";
  /** Keeps the bytes of a character the next read finishes. */
  let decoder = new StringDecoder("utf8");
  let waiting = 0;
  const running = new Set<string>();
  const line = (text: string) => {
    if (text.includes('"queue-operation"')) {
      const op = /"operation":"(\w+)"/.exec(text)?.[1];
      if (op === "enqueue") waiting++;
      else if (op === "dequeue" || op === "remove") waiting = Math.max(0, waiting - 1);
      return;
    }
    if (text.includes('"turn_duration"') && text.includes('"type":"system"')) {
      // The turn ended: no tool runs. What waits starts the next turn (its dequeue), so the count may start over.
      running.clear();
      waiting = 0;
      return;
    }
    if (!text.includes('"tool_use"') && !text.includes('"tool_result"')) return;
    let entry: { type?: string; message?: { content?: unknown } };
    try {
      entry = JSON.parse(text) as typeof entry;
    } catch {
      return;
    }
    const content = Array.isArray(entry.message?.content) ? (entry.message.content as { type?: string; id?: string; name?: string; tool_use_id?: string }[]) : [];
    for (const block of content) {
      if (entry.type === "assistant" && block.type === "tool_use" && block.id && !WAIT_TOOL.test(block.name ?? "")) running.add(block.id);
      else if (entry.type === "user" && block.type === "tool_result" && block.tool_use_id) running.delete(block.tool_use_id);
    }
  };
  const read = () => {
    // Found once, then kept while it is there (finding it reads every project's folder).
    const now = file && existsSync(file) ? file : transcript();
    if (now !== file) {
      file = now;
      offset = size(now);
      rest = "";
      decoder = new StringDecoder("utf8");
      waiting = 0;
      running.clear();
      return;
    }
    if (!file) return;
    const end = size(file);
    if (end < offset) {
      offset = end;
      rest = "";
      decoder = new StringDecoder("utf8");
      return;
    }
    while (offset < end) {
      const buffer = Buffer.alloc(Math.min(end - offset, CHUNK));
      let got = 0;
      try {
        const fd = openSync(file, "r");
        try {
          got = readSync(fd, buffer, 0, buffer.length, offset);
        } finally {
          closeSync(fd);
        }
      } catch {
        return;
      }
      if (!got) return;
      offset += got;
      const lines = (rest + decoder.write(buffer.subarray(0, got))).split("\n");
      rest = lines.pop() ?? "";
      for (const text of lines) if (text) line(text);
    }
  };
  return {
    busy() {
      read();
      return waiting > 0 || running.size > 0;
    },
  };
}

/**
 * The gate: `push` sends an urgent event (the owner's words) at once, another at once only when nothing is held and the
 * session isn't busy; else it is held, in order, until the session isn't busy (or HOLD_MAX_MS). `end` sends what is
 * held and lets everything through from then on.
 */
export function ownerFirst<T>(o: { send: (item: T) => void; urgent: (item: T) => boolean; busy: () => boolean; pollMs?: number; holdMaxMs?: number }) {
  const held: { item: T; at: number }[] = [];
  let ended = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const release = () => {
    clearTimeout(timer);
    timer = undefined;
    for (const { item } of held.splice(0)) o.send(item);
  };
  const tick = () => {
    timer = undefined;
    if (!held.length) return;
    if (!o.busy() || Date.now() - held[0]!.at >= (o.holdMaxMs ?? HOLD_MAX_MS)) return release();
    timer = setTimeout(tick, o.pollMs ?? GATE_POLL_MS);
  };
  return {
    push(item: T) {
      if (ended || o.urgent(item) || (!held.length && !o.busy())) return o.send(item);
      held.push({ item, at: Date.now() });
      timer ??= setTimeout(tick, o.pollMs ?? GATE_POLL_MS);
    },
    end() {
      ended = true;
      release();
    },
    held: () => held.map((h) => h.item),
  };
}

/** Briefs handed over together, the owner's words first, each side in its own order. */
export const ownerFirstOrder = <B extends { owner?: true }>(briefs: B[]): B[] => [...briefs.filter((b) => b.owner), ...briefs.filter((b) => !b.owner)];
