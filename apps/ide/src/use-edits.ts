// Per-file edits in IDE: debounced writes, exponential retry on lost answers, line-by-line conflict merging,
// and handoff when a file is removed or unmade while the person typed in it.
import { errorText } from "alto-ui/error-text";
import { withEnds } from "alto-ui/line-hunks";
import { mergeLines } from "alto-ui/merge-lines";
import { behind } from "alto-ui/on-page-away";
import { wordsLeft } from "../../shared/words-left";
import { useRef, useState } from "react";
import { StatewireSendError } from "statewire";
import type { Stale } from "../backend/src/host";
import type { File } from "./files-tree";

/** A command's refusal: its code, and what came with it. */
export const refusal = (e: unknown) => (e instanceof StatewireSendError ? (e.failure as { code?: string; payload?: unknown }) : {});

/** What is typed in a file: over `base`, its text at `version`. `clash`: someone else changed the same lines since. `refused`: why the project didn't take it, in its words, until it does. */
export type Edit = { text: string; base: string; version: string; clash?: boolean; refused?: string };

/** What a page leaves that the project may not have (apps/shared/words-left.ts): what was typed in each file, and the texts of its writes that weren't answered; the new files; and the words that no file has. */
type Left = { typed: Record<string, Edit & { path: string; unsure: string[] }>; coming: [id: string, path: string, text: string][]; loose: [id: string, text: string][] };

export interface Writes {
  /** The project's LiveWorker, and this page's name. */
  file: string;
  page: string;
  /** Words of this page's that no file has, by an id of theirs. */
  loose: ReadonlyMap<string, { text: string }>;
  /** `n`: which of this page's writes it is; `after`: the one it goes right behind. */
  write: (id: string, text: string, version: string, n: number, after?: number) => Promise<{ version: string }>;
  /** Writes go unanswered again, while they keep being tried; or none does any longer. Said once each. */
  late: (yes: boolean) => void;
  /** Someone else removed a file with text typed in it that the project never had. */
  removed: (path: string, text: string) => void;
  /** A new file is gone that the project never made, whatever became of it, and it had text: this is all there is of it. */
  unmade: (id: string, path: string, text: string) => void;
  /** Words that no file had as the page before this one went. */
  left: (id: string, text: string) => void;
}

/**
 * What is typed in each file and isn't in the project yet: written 600ms after the last key. Text the project refused
 * stays, so nothing typed is lost, and goes again with the next key or ⌘S. A write whose answer was lost goes again by
 * itself. When the file has changed since the typing began, the two changes are merged and written; where they clash, it
 * waits for the person (keepMine, takeTheirs). Until the project has it, this browser keeps it for the page after this one.
 */
export function useEdits(project: Writes) {
  // What the page draws from. `edits` stays the same object, so what it answers isn't asked for again by itself.
  const [shown, show] = useState<Record<string, Edit>>({});
  const latest = useRef(project);
  latest.current = project;
  const [edits] = useState(() => {
    let typed: Record<string, Edit> = {};
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    /** Each file's writes, one after another: the next is over the text the last one left. */
    const sending = new Map<string, Promise<boolean>>();
    /** The files with a write on its way, the text it brings, and its number. */
    const writing = new Map<string, { text: string; n: number }>();
    let count = 0;
    /** The texts of each file's writes whose answers were lost: the project may have one of them. */
    const unsure = new Map<string, Set<string>>();
    /** The files whose writes went unanswered more than once in a row. */
    const late = new Set<string>();
    const paths = new Map<string, string>();
    /** The new files the project hasn't made yet (optimistic, with no version), and what is in each. */
    const coming = new Map<string, { path: string; text: string }>();
    /** The files this person removes, whose typing goes with them. */
    const removing = new Set<string>();
    /** The project's files, once they are here. */
    let there: File[] = [];
    let keepLeft: ReturnType<typeof wordsLeft<Left>> | undefined;
    const keepWords = (now?: "now") => {
      const { loose } = latest.current;
      const some = Object.keys(typed).length || loose.size || [...coming.values()].some(({ text }) => text.trim());
      const left = (): Left => ({
        typed: Object.fromEntries(Object.entries(typed).map(([id, edit]) => [id, { ...edit, path: paths.get(id) ?? "", unsure: [...(unsure.get(id) ?? []), writing.get(id)?.text ?? []].flat() }])),
        coming: [...coming].map(([id, { path, text }]) => [id, path, text]),
        loose: [...loose].map(([id, { text }]) => [id, text]),
      });
      keepLeft?.(some ? left() : undefined, now);
    };
    const set = (next: Record<string, Edit>) => {
      typed = next;
      show(next);
      keepWords();
    };
    const put = (id: string, edit: Edit) => set({ ...typed, [id]: edit });
    const drop = (id: string) => {
      clearTimeout(timers.get(id));
      timers.delete(id);
      unsure.delete(id);
      set(Object.fromEntries(Object.entries(typed).filter(([other]) => other !== id)));
    };
    async function write(id: string): Promise<boolean> {
      let lost = 0;
      const answered = () => {
        lost = 0;
        if (late.delete(id) && !late.size) latest.current.late(false);
      };
      for (;;) {
        const edit = typed[id];
        if (!edit) {
          answered();
          return true;
        }
        let version: string;
        const n = ++count;
        writing.set(id, { text: edit.text, n });
        try {
          ({ version } = await latest.current.write(id, edit.text, edit.version, n));
        } catch (e) {
          writing.delete(id);
          if (!(e instanceof StatewireSendError && e.failure.fate === "rejected")) {
            // The page is going.
            if (e instanceof StatewireSendError && "cause" in e.failure && e.failure.cause === "unmount") return false;
            if (typed[id]) unsure.set(id, new Set(unsure.get(id)).add(edit.text));
            if (++lost === 2 && late.add(id).size === 1) latest.current.late(true);
            await new Promise((done) => setTimeout(done, Math.min(1000 * 2 ** (lost - 1), 15_000)));
            continue;
          }
          answered();
          const { code, payload } = refusal(e);
          // A file that is gone is keep's to tell.
          if (code !== "stale") {
            if (code !== "not-found" && typed[id]) put(id, { ...typed[id], refused: errorText(e) });
            return false;
          }
          const theirs = payload as Stale;
          const now = typed[id];
          if (!now) return true;
          // Their text may be this page's own, by the write whose answer was lost.
          const own = unsure.get(id)?.has(theirs.text);
          unsure.delete(id);
          const both = own ? { text: now.text, clash: false } : mergeLines(now.base, now.text, theirs.text);
          if (both.clash) {
            put(id, { ...now, clash: true });
            return false;
          }
          put(id, { text: both.text, base: theirs.text, version: theirs.version });
          continue;
        }
        // One sent right behind this as the page left (leave) isn't answered yet: its text is still this page's own.
        if (writing.get(id)?.n === n) unsure.delete(id);
        writing.delete(id);
        answered();
        const now = typed[id];
        // Unless more was typed meanwhile: that goes when its own time comes.
        if (now?.text === edit.text) drop(id);
        else if (now) put(id, { text: now.text, base: edit.text, version });
        return true;
      }
    }
    function send(id: string): Promise<boolean> {
      clearTimeout(timers.get(id));
      timers.delete(id);
      const sent = (sending.get(id) ?? Promise.resolve(true)).then(() => write(id));
      sending.set(id, sent);
      return sent;
    }
    /** What a page that is gone left: it is typed here now, over what the project has by now, and written. */
    async function takeWords({ typed: theirs, coming: made, loose }: Left) {
      for (const [id, { path, unsure: sent, ...edit }] of Object.entries(theirs)) {
        const file = there.find((f) => f.id === id);
        if (!file) {
          const unmade = made.find(([one]) => one === id);
          if (unmade) unmade[2] = edit.text;
          else latest.current.removed(path, edit.text);
          continue;
        }
        if (file.text === edit.text) continue;
        const now = typed[id];
        const over = now?.base ?? file.text;
        // What is there may be a write of that page's whose answer was lost: the typing is over it then.
        const from = sent.includes(over) ? over : edit.base;
        if (now) put(id, { ...now, text: mergeLines(from, edit.text, now.text, true).text });
        else {
          unsure.set(id, new Set(sent));
          put(id, { text: edit.text, base: from, version: from === file.text ? file.version : edit.version });
        }
        void send(id);
      }
      for (const [id, path, text] of made) if (text.trim() && !there.some((f) => f.id === id)) latest.current.unmade(id, path, text);
      for (const [id, text] of loose) latest.current.left(id, text);
      keepWords("now");
    }
    return {
      /** Keeps what the project doesn't have, for the page after this one. */
      keepWords,
      type(file: File, text: string) {
        const { id } = file;
        const over = typed[id] ?? { base: file.text, version: file.version };
        put(id, { ...over, text: withEnds(over.base, text) });
        clearTimeout(timers.get(id));
        timers.set(id, setTimeout(() => void send(id), 600));
      },
      /** Writes everything typed now. Whether the project took it all. */
      flush: async () => (await Promise.all(Object.keys(typed).map(send))).every(Boolean),
      /** The page goes: what is typed is written, right behind a write of the same file that is on its way. */
      leave() {
        for (const [id, { text, version }] of Object.entries(typed)) {
          const answer = behind(writing.get(id), text, (after) => {
            writing.set(id, { text, n: ++count });
            return latest.current.write(id, text, version, count, after);
          });
          if (answer) {
            // For a page that is brought back: the project may have this text, too. If it says so, the typing is over it.
            unsure.set(id, new Set(unsure.get(id)).add(text));
            const took = ({ version }: { version: string }) => void (typed[id] && put(id, { text: typed[id].text, base: text, version }));
            sending.set(id, sending.get(id)!.then(() => answer.then(took, () => {})).then(() => true));
          }
          void send(id);
        }
        keepWords("now");
      },
      waiting: () => Object.keys(typed).length > 0,
      /** Whether a new file with something in it isn't in the project yet. */
      coming: () => [...coming.values()].some(({ text }) => text.trim()),
      /** Ends a clash with what is typed here on the lines both changed. The rest of their change is kept. */
      keepMine(file: File) {
        const edit = typed[file.id];
        if (!edit) return;
        put(file.id, { text: mergeLines(edit.base, edit.text, file.text).text, base: file.text, version: file.version });
        void send(file.id);
      },
      /** Ends a clash with the file as the project has it. */
      takeTheirs: (file: File) => drop(file.id),
      /** What is in the new file `id`, which wasn't made: whoever takes it here has it from now on, and `unmade` isn't told. */
      take(id: string): string | undefined {
        const text = typed[id]?.text ?? coming.get(id)?.text;
        drop(id);
        coming.delete(id);
        return text;
      },
      /** What the person has seen of a file as Remove asks about it: its text, and those of this page's own it may have by the answer. */
      seen: ({ id, text }: File) => [text, ...(unsure.get(id) ?? []), writing.get(id)?.text, typed[id]?.text].filter((own) => own !== undefined),
      /**
       * Removes a file by `remove`, and what is typed in it. `text`: what the project has; with a write of this page's on its way, it will have that.
       * Where that isn't among the texts it was `seen` with, somebody else changed it while Remove asked: what was seen goes along, so it stays.
       */
      async remove(id: string, text: string, seen: string[], remove: (text: string) => Promise<unknown>) {
        removing.add(id);
        const now = writing.get(id)?.text ?? text;
        try {
          await remove(seen.includes(now) ? now : seen[0]!);
        } finally {
          removing.delete(id);
        }
      },
      /**
       * When the project turns out to have a write whose answer was lost, the typing is over that text now. That a file
       * reads like the typing says nothing else: an undo does too, while the write before it is on its way. What is
       * typed in a file that is gone goes with it, but is handed over first when someone else removed it.
       */
      keep(files: File[]) {
        there = files;
        for (const file of files) {
          paths.set(file.id, file.path);
          if (file.version) coming.delete(file.id);
          else coming.set(file.id, { path: file.path, text: file.text });
        }
        for (const [id, { path }] of [...coming]) {
          if (files.some((f) => f.id === id)) continue;
          const text = this.take(id);
          if (text?.trim() && !removing.has(id)) latest.current.unmade(id, path, text);
        }
        for (const [id, edit] of Object.entries(typed)) {
          const file = files.find((f) => f.id === id);
          if (file && !writing.has(id) && unsure.get(id)?.has(file.text)) {
            unsure.delete(id);
            if (file.text === edit.text) drop(id);
            else put(id, { text: edit.text, base: file.text, version: file.version });
          }
          if (file) continue;
          drop(id);
          if (!removing.has(id)) latest.current.removed(paths.get(id)!, edit.text);
        }
        keepLeft ??= wordsLeft<Left>(latest.current.file, latest.current.page, takeWords);
        keepWords();
      },
    };
  });
  return { edits, typed: shown };
}
