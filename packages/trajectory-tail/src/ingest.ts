// The host's half of ingest: one agent file's bytes as they arrive in offset chunks (the tailer's), cut into lines and
// folded (@assistant-ui/trajectory's LogFold). Nothing of the bytes is kept but the last PREFIX of them, to check that the
// next chunk continues the same file.
//
//   accept(offset, bytes, digest)   200 { acked }                 applied, or already held (a resend)
//                                   409 { expected }              the host's copy ends at `expected`: send from there
//                                   409 { expected: 0, reason }   "prefix": not the file the host holds (replaced,
//                                                                 truncated): a new generation, from 0. "replay": the
//                                                                 fold needs the lines again from the first.
//
// A replay (the fold's, after a rewind it can't undo in place) reads the file again from 0 up to where it was; the
// bytes past that fold as new.
import { createHash } from "node:crypto";
import type { LogFold } from "@assistant-ui/trajectory/convert";

/** How many bytes before an offset the prefix digest covers (seshi's "tail"). */
export const PREFIX = 4096;

export const prefixDigest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export type Answer = { status: 200; acked: number } | { status: 409; expected: number; reason?: "prefix" | "replay" };

export interface LogIngest {
  readonly size: number;
  /** The next byte to send. During replay this trails the held size. */
  readonly acked: number;
  readonly lines: number;
  /** `restart`: the file was replaced or cut short, and this is its new start (offset 0). */
  accept(offset: number, bytes: Uint8Array, digest?: string, restart?: boolean): Answer;
}

const NL = 0x0a;
// Bytes kept past a call are copied (new Uint8Array(view)): a chunk may be a view of the sender's buffer, which it reuses.
const decoder = new TextDecoder();

/** `onRebuild` reports a new generation or a replay that finishes without appending bytes. */
export function logIngest(fold: () => LogFold, onRebuild: (fold: LogFold) => void): LogIngest & { readonly fold: LogFold } {
  let current = fold();
  let size = 0;
  let lines = 0;
  let last = new Uint8Array(0);
  let carry: Uint8Array = new Uint8Array(0);
  /** A replay in progress: the bytes up to `end` are read again from `at`. */
  let replay: { end: number; at: number; line: number } | undefined;

  const reset = () => {
    current = fold();
    size = lines = 0;
    last = new Uint8Array(0);
    carry = new Uint8Array(0);
    replay = undefined;
    onRebuild(current);
  };
  const keepLast = (bytes: Uint8Array) => {
    if (bytes.length >= PREFIX) last = new Uint8Array(bytes.subarray(bytes.length - PREFIX));
    else {
      const joined = new Uint8Array(Math.min(PREFIX, last.length + bytes.length));
      const from = last.subarray(Math.max(0, last.length + bytes.length - PREFIX));
      joined.set(from);
      joined.set(bytes, from.length);
      last = joined;
    }
  };

  /** Folds whole lines of `bytes` (which start at a line start); returns how many bytes it took when the fold asked for a replay. */
  const foldLines = (bytes: Uint8Array): number | undefined => {
    let start = 0;
    for (let i = bytes.indexOf(NL); i !== -1; i = bytes.indexOf(NL, start)) {
      lines++;
      current.line(decoder.decode(bytes.subarray(start, i)), lines);
      start = i + 1;
      if (current.replay) return start;
    }
    carry = new Uint8Array(bytes.subarray(start));
    return undefined;
  };

  const ingest: LogIngest & { readonly fold: LogFold } = {
    get size() {
      return size;
    },
    get acked() {
      return replay?.at ?? size;
    },
    get lines() {
      return lines;
    },
    get fold() {
      return current;
    },
    accept(offset, bytes, digest, restart) {
      if (restart && offset === 0 && size > 0) reset();
      if (replay) {
        if (offset !== replay.at) return { status: 409, expected: replay.at, reason: "replay" };
        const upTo = Math.min(bytes.length, replay.end - replay.at);
        let start = 0;
        const part = bytes.subarray(0, upTo);
        for (let i = part.indexOf(NL); i !== -1; i = part.indexOf(NL, start)) {
          replay.line++;
          current.replayLine(decoder.decode(part.subarray(start, i)), replay.line);
          start = i + 1;
        }
        if (start !== upTo && replay.at + upTo < replay.end) {
          // A chunk cut inside a line: take only whole lines, and ask for the rest from the line's start.
          replay.at += start;
          return { status: 409, expected: replay.at, reason: "replay" };
        }
        replay.at += upTo;
        if (replay.at < replay.end) return { status: 200, acked: replay.at };
        replay = undefined;
        if (upTo < bytes.length) return ingest.accept(size, bytes.subarray(upTo));
        onRebuild(current);
        return { status: 200, acked: size };
      }
      if (offset > size) return { status: 409, expected: size };
      if (offset + bytes.length <= size) return { status: 200, acked: size };
      if (offset < size) return { status: 409, expected: size };
      if (size > 0 && digest !== undefined && digest !== prefixDigest(last)) {
        reset();
        return { status: 409, expected: 0, reason: "prefix" };
      }
      const all = carry.length ? concat(carry, bytes) : bytes;
      const took = foldLines(all);
      if (took !== undefined) {
        // The fold wants the lines again: what it took counts as held, and the replay reads up to there.
        const held = size - carry.length + took;
        keepLast(bytes.subarray(0, took - carry.length));
        size = held;
        carry = new Uint8Array(0);
        replay = { end: size, at: 0, line: 0 };
        return { status: 409, expected: 0, reason: "replay" };
      }
      keepLast(bytes);
      size += bytes.length;
      return { status: 200, acked: size };
    },
  };
  return ingest;
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}
