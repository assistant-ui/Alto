// Browser-local dump storage (signed out / on-device files) and moving local dumps into a LiveWorker file.
import { leftOf } from "alto-ui/as-seen";
import { below, layAgain } from "alto-ui/lay";
import type { MoveIn, MoveWords } from "alto-ui/move-in";
import { holds } from "alto-ui/rebase";
import { fullNote, goneNote, sameItems, useKept } from "alto-ui/shared-kept";
import { useState } from "react";
import type { StatewireClient } from "statewire";
import type { Commands, Output, State, Wrote } from "../backend/src/host";

/** What the page works on: the dump with its results, and the three things done to it. */
export type Source = {
  state: State | undefined;
  commands: {
    [K in "write" | "add" | "remove" | "clear"]: (
      ...args: Parameters<Commands[K]>
    ) => Promise<unknown>;
  };
  outbox: Pick<StatewireClient.Outbox, "entries" | "remove">;
};

/** The longest dump a file takes (the host's MAX_CHARS). */
export const MAX_CHARS = 100_000;

/**
 * How the dump this browser kept under `key` (a file on this device before it moved to the person's host, or one made
 * signed out with no file) moves into the file `to` (alto-ui/move-in): all of it in one command, which puts its text
 * and its formatted versions below the file's own (Commands.takeIn). What the file has already isn't added twice.
 */
export function moveOf(key: string, to: string, file: () => State, takeIn: (...args: Parameters<Commands["takeIn"]>) => Promise<unknown>, copy: (text: string) => void): MoveIn {
  return {
    key,
    to,
    read() {
      const dump = kept(key);
      return dump && { parts: [...(dump.text.trim() ? [{ id: "text", what: dump.text }] : []), ...[...dump.outputs].reverse().map((o) => ({ id: `output:${o.id}`, what: { kind: o.kind, title: o.title, items: o.items } }))] };
    },
    cant() {
      const text = kept(key)?.text ?? "";
      if (below(file().text, text).length <= MAX_CHARS) return undefined;
      return { text: "A dump you made signed out is only on this device", detail: "It is too long to add to this file.", action: { label: "Copy it", stays: true, run: () => copy(text) } };
    },
    empty: () => !file().text.trim() && !file().outputs.length,
    // An output gets another id there, so what was changed here since is added again.
    there: () => undefined,
    next: (left) => left,
    add: (parts) => takeIn(parts.flatMap((p) => (typeof p.what === "string" ? [p.what] : []))[0] ?? "", parts.flatMap((p) => (typeof p.what === "string" ? [] : [p.what as Output]))),
    drop: () => localStorage.removeItem(key),
  };
}

export const MOVE_WORDS: MoveWords = {
  moving: "Moving your dump from this device…",
  parts: "A dump",
  where: "Its text goes below the text that is there.",
  file: "this file",
  elsewhere: { text: "Part of a dump you made signed out may still be only on this device", detail: "To finish, open the file it was moving into in this browser." },
};

/** The dump in a kept text, with the results that are as they were in `was` the same ones; undefined when it holds none. */
function dumpIn(text: string, was?: State): State | undefined {
  try {
    const state = JSON.parse(text) as State;
    if (typeof state.text === "string" && Array.isArray(state.outputs))
      return { ...state, outputs: sameItems(state.outputs, was?.outputs) };
  } catch {
    // Nothing kept there.
  }
  return undefined;
}
const kept = (key: string) => dumpIn(localStorage.getItem(key) ?? "");

/** Nothing waits to be sent where nothing is sent. */
const NO_OUTBOX: Source["outbox"] = { entries: [], remove: () => {} };

/**
 * A dump kept in this browser only, under `storage`: a file on this device, which has no LiveWorker behind it (signed
 * out of Alto Cloud). Speaking and formatting work the same; nothing is shared and agents can't reach it. Every window
 * that has it open shares it (alto-ui/shared-kept).
 */
export function useLocalDump(storage: string): Source & { unkept?: string } {
  const [state, change, unkept] = useKept<State>(storage, dumpIn, () => ({ text: "", rev: 0, outputs: [] }));
  const [commands] = useState<Source["commands"]>(() => {
    return {
      // As the file does (Commands.write): over another window's newer text it isn't saved, and that is answered.
      write: async (text, base) => {
        let wrote: Wrote | undefined;
        /** The text this one was written over; none where it wasn't taken. */
        let over: string | undefined;
        change((s) => {
          const rev = s.rev ?? 0;
          if (!wrote) {
            wrote = rev === base ? { rev: rev + 1 } : { rev, ...(s.text !== text && { text: s.text }) };
            if (rev === base) over = s.text;
          }
          if (over === undefined) return s;
          if (rev === base && s.text === over) return { ...s, text, rev: rev + 1 };
          // Laid again over what another window wrote since (alto-ui/shared-kept): it was answered as saved, so it stays, beside theirs.
          return holds(over, text, s.text) ? s : { ...s, text: layAgain(over, text, s.text), rev: rev + 1 };
        });
        return wrote!;
      },
      add: async (kind, title, items, alone, _once, _n, saw) => {
        // Made once: a change may be laid again over what another window wrote. Two windows can make one in the same
        // millisecond.
        const made = { id: Date.now() + Math.random(), kind, title, items, at: Date.now() };
        change((s) => (s.outputs.some((o) => o.id === made.id) ? s : { ...s, outputs: [made, ...(alone ? leftOf(s.outputs, saw) : s.outputs)] }));
      },
      remove: async (id) =>
        change((s) => ({
          ...s,
          outputs: s.outputs.filter((o) => o.id !== id),
        })),
      clear: async (_once, _n, saw) => change((s) => ({ ...s, outputs: leftOf(s.outputs, saw) })),
    };
  });
  const note = unkept && (unkept === "gone" ? goneNote : fullNote)("dump");
  return { state, commands, outbox: NO_OUTBOX, unkept: note && `${note.text}. ${note.detail}` };
}
