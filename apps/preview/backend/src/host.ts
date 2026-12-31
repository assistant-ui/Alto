// Preview's Statewire host: the file's state for the page, its commands, and its MCP server for agents, all one
// instance, served by @alto-os/sdk/statewire's statewireFile (previewHost). The state is what the original is; its bytes
// go beside it, part by part, into the file's store (alto-ui/original-host).
//
//   State   { original: { id, name, type, size, at } | null }
//   Page    begin, then each part (PUT /parts/<id>/<n>), then finish, which shows it to everyone; cancel; rename
//   Tools   below: each says itself what it does and takes
//   Events  replaced   another original is shown, from the page or an agent
//
// Hooks come from "react", which this package's build and `pnpm app:stub` read as
// tap's react-shim, so a hook inside the resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type FileEvents, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { StatewireReject, useStatewireCommands, useStatewireState } from "statewire/host";
import { useEffect } from "react";
import { tool, useMcpEvent, useMcpServer } from "statewire/mcp";
import { asSeen, markOf, notDone, SHOWN } from "alto-ui/as-seen";
import { extensionOf, kindOf } from "alto-ui/file-kinds";
import { encodingOf, wordsOf } from "alto-ui/file-text";
import { mayRename, PART, type Original, type Saw } from "alto-ui/original";
import { begin, idOf, nameOf, type Store } from "alto-ui/original-host";
import type { Atomic } from "../../../shared/statewire-app";
import { wholeCommands } from "../../../shared/whole-commands";

export type State = { original: Original | null };
export type Commands = {
  begin(id: string, name: string, type: string, size: number): { id: string };
  /** `saw`: the id of the original there was for whoever puts this one in its place, "" for none (alto-ui/as-seen); another one put here since stays. */
  finish(id: string, saw?: string): Original;
  cancel(id: string): { canceled: string };
  /** `saw`: the original it was for them, its id and name; one that has another by now keeps it. */
  rename(name: string, saw?: Saw): { name: string };
};

/** The most one read answers, in bytes: about what an agent takes in at once. */
const MAX_READ = 100_000;

const reject = (message: string, code: string): never => {
  throw new StatewireReject(message, { code });
};

interface PreviewFile {
  store: Store;
  /** The file's events (@alto-os/sdk/statewire's fileEvents): every change raises its own through it. */
  events: FileEvents;
  /** Shows an original that didn't come through a command, once the host is built. */
  show?: (now: Original) => void;
  atomic: Atomic;
}

/** Shows an original once all of it is here, and says whether it is another one than before. */
export function finish(store: Store, id: unknown): { now: Original; another: boolean } {
  const before = store.shown()?.id;
  const now = store.finish(idOf(id));
  return { now, another: now.id !== before };
}

const INFO = {
  type: "object",
  properties: {
    name: { type: "string" },
    kind: { type: "string", description: "The viewer it is shown in: pdf, video, audio, image, table, text, or other for none." },
    type: { type: "string", description: "Its media type." },
    size: { type: "integer", description: "In bytes." },
    at: { type: "integer", description: "When it was put here (ms)." },
  },
  required: ["name", "kind", "type", "size", "at"],
} as const;
export const infoOf = ({ name, type, size, at }: Original) => ({ name, kind: kindOf(name, type), type, size, at });

const PreviewHost = resource((file: PreviewFile) => {
  const [state, ctl] = useStatewireState<State>(() => ({ original: file.store.shown() }));
  const replaced = useMcpEvent({ description: "Another original is shown, from the page or an agent.", payload: INFO });
  const { emit } = replaced;
  useEffect(() => file.events.attach({ replaced: emit }), [file, emit]);
  useEffect(() => {
    file.show = (now) => void (state.original = now);
    return () => void (file.show = undefined);
  }, [file, state]);

  const commands = useStatewireCommands(wholeCommands(file, ctl, {
    async begin(id: string, name: string, type: string, size: number) {
      if (!canWrite(this)) reject("Only the file's owner and editors put a file here.", "forbidden");
      return begin(file.store, id, name, type, size);
    },
    finish(id: string, saw?: string) {
      if (!canWrite(this)) reject("Only the file's owner and editors put a file here.", "forbidden");
      const there = state.original?.id ?? "";
      if (there !== id && !asSeen(there, saw)) reject("Someone has put another file here since, so it stays.", "changed");
      const { now, another } = finish(file.store, id);
      state.original = now;
      if (another) file.events.emit("replaced", infoOf(now), this.caller);
      return now;
    },
    async cancel(id: string) {
      if (!canWrite(this)) reject("Only the file's owner and editors put a file here.", "forbidden");
      await file.store.cancel(idOf(id));
      return { canceled: id };
    },
    rename(name: string, saw?: Saw) {
      if (!canWrite(this)) reject("Only the file's owner and editors rename it.", "forbidden");
      if (!state.original) reject("There is no file here yet.", "nothing-here");
      const text = nameOf(name);
      if (!mayRename(state.original!, text, saw)) reject("Someone has renamed this or put another file here since, so its name stays.", "changed");
      state.original = file.store.rename(text);
      return { name: text };
    },
  }));

  /** Refuses an agent's write unless what is here is still what it read (`rev`; none where nothing is), with what is here now. */
  const asRead = async (rev: string | undefined) => {
    const o = file.store.shown();
    if ((rev ?? "") === (o?.id ?? "")) return;
    if (!o) return reject("The file you read isn't here any more. Nothing was written. To put yours here, write without a rev.", "stale");
    const kind = kindOf(o.name, o.type);
    const is = `${o.name} (${kind}, ${o.size} bytes)`;
    // Of another kind that is all read could say. Words that can't be had, as another file comes just then, are as good as too long.
    const isText = kind === "text" || kind === "table";
    const all = isText && o.size <= SHOWN ? await file.store.bytes(o, 0, o.size).then((bytes) => wordsOf(bytes, encodingOf(bytes)), () => undefined) : undefined;
    if (all && !all.clean) reject(`Nothing was done. The file here is ${is} now, not the one you read. ${NO_REV}`, "stale");
    const words = !isText ? is : all ? `${is}\n\n${all.text}` : "";
    reject(notDone({ what: "The file here", named: rev, now: o.id, text: words, ...(!words && { why: `The file here is ${is} now, not the one you read.` }) }), "stale");
  };
  const mcp = useMcpServer({
    name: "preview",
    instructions: "One original file (a PDF, a video, audio, a picture, a table or text) that people see in a viewer made for its kind. info says what it is, read reads the words of a text or a table, write puts a text or a table in its place (over the rev read answered, or info for another kind), rename renames it. Other kinds are put here by a person, on the page. wait_for_events waits for replaced: another original is shown.",
    tools: {
      info: tool({
        description: "What the original is: its name, kind, media type, size and when it was put here, and its rev, which write asks for; a text's or a table's comes with its words, from read. original is null when there is none yet.",
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: () => {
          const o = state.original;
          if (!o) return { original: null };
          const kind = kindOf(o.name, o.type);
          // Of another kind this is all there is to read of it.
          return { original: { ...infoOf(o), ...(kind !== "text" && kind !== "table" && { rev: o.id }) } };
        },
      }),
      read: tool({
        description: `The words of a text or a table (kind text or table), from byte \`from\` (0 unless given), up to ${MAX_READ} bytes at a time. Answers next, the byte to read on from, while there is more, and part_of, to send along with it. The last part has its rev, which write asks for. A file that isn't all text in UTF-8, or in UTF-16 with its byte order mark, has no_rev instead, which says why. Other kinds have no words to read here.`,
        parameters: { type: "object", properties: { from: { type: "integer", minimum: 0 }, bytes: { type: "integer", minimum: 4, maximum: MAX_READ }, part_of: { type: "string", description: "With from: what the part before answered." } } },
        annotations: { readOnlyHint: true },
        execute: async ({ from = 0, bytes = MAX_READ, part_of }: { from?: number; bytes?: number; part_of?: string }) => {
          // The store's: the state's own object becomes the next original while this one is read.
          const o = file.store.shown() ?? reject("There is no file here yet.", "nothing-here");
          const kind = kindOf(o.name, o.type);
          if (kind !== "text" && kind !== "table") reject(`${o.name} is ${kind === "other" ? "not text" : `a file of kind ${kind}`}: only a text or a table can be read here.`, "not-text");
          if (!Number.isSafeInteger(from) || from < 0 || !Number.isSafeInteger(bytes) || bytes < 4 || bytes > MAX_READ) reject(`from counts from 0, and bytes is 4 to ${MAX_READ}.`, "bad-range");
          // Says that all before `at` was read, of this very file.
          const upTo = (at: number) => markOf([o.id, at]);
          if (part_of !== undefined && part_of !== upTo(from)) reject("This isn't where the part before ended, or somebody has put another file here since. Read it from the beginning.", "stale");
          const encoding = encodingOf(await file.store.bytes(o, 0, 3));
          // UTF-16 is read from a whole unit on.
          const at = encoding?.startsWith("utf-16") ? from - (from % 2) : from;
          const all = await file.store.bytes(o, at, at + bytes);
          const more = at + all.length < o.size;
          // A character cut in two at the end is the next read's.
          const whole = more ? wholeCharacters(all, encoding) : all.length;
          const { text, clean } = wordsOf(all.subarray(0, whole), encoding, at > 0);
          // The rev goes only to whoever has had all of it, as it is: words that were lost in the reading would be lost in what is written over it.
          const had = from === 0 || part_of !== undefined;
          const no_rev = had && !clean && NO_REV;
          return { text, ...(more && { next: at + whole }), ...(no_rev ? { no_rev } : had && (more ? { part_of: upTo(at + whole) } : { rev: o.id })) };
        },
      }),
      write: tool({
        description: `Puts a text or a table here, in place of what is there, which is gone for everyone on the file. name's extension picks the viewer: notes.md, data.csv, main.py. Up to 1 MB, kept as UTF-8 whatever was there, with a byte order mark where the one there had one and has the same extension. \`rev\`: the one read or write answered for what is there, or info where it is no text; none where nothing is. Refused where somebody has put another there since, with what that is. Answers what is there now, with its rev.`,
        parameters: { type: "object", properties: { name: { type: "string" }, text: { type: "string" }, rev: { type: "string" } }, required: ["name", "text"], additionalProperties: false },
        annotations: { destructiveHint: true },
        execute: async ({ name, text, rev }: { name: string; text: string; rev?: string }, { caller }) => {
          const kind = kindOf(nameOf(name), "");
          if (kind !== "text" && kind !== "table") reject("write takes a text or a table: a name such as notes.md, data.csv or main.py.", "not-text");
          // read answers a text without its byte order mark, by which Excel knows a CSV is Unicode: one that was there stays. Not in a file of another format, such as a JSON or a script, which it would break.
          const o = file.store.shown();
          const marked = o && extensionOf(o.name) === extensionOf(nameOf(name)) && encodingOf(await file.store.bytes(o, 0, 3).catch(() => new Uint8Array()));
          const bytes = new TextEncoder().encode(marked ? text.replace(/^\ufeff?/, "\ufeff") : text);
          if (bytes.length > PART) reject("write takes at most 1 MB.", "too-big");
          await asRead(rev);
          const id = crypto.randomUUID();
          const as = commands.as(caller);
          await as.begin(id, name, kind === "table" ? "text/csv" : "text/plain", bytes.length);
          await file.store.put(id, 0, bytes.buffer as ArrayBuffer);
          // Another may have come while this one was on its way.
          const now = await as.finish(id, rev ?? "").catch(async (e: unknown) => {
            void as.cancel(id).catch(() => {});
            await asRead(rev);
            throw e;
          });
          return { original: { ...infoOf(now), rev: now.id } };
        },
      }),
      rename: tool({
        description: "Renames the original. Its extension picks the viewer, so keep it.",
        parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"], additionalProperties: false },
        annotations: { idempotentHint: true },
        execute: ({ name }: { name: string }, { caller }) => commands.as(caller).rename(name),
      }),
    },
    events: { replaced },
    eventStore: file.events.store,
  });
  return { state, commands, mcp };
});

const NO_REV = "This isn't all text in UTF-8, or in UTF-16 with its byte order mark, so its words can't all be read and there is no rev to write over it with. Ask a person to put it here again, saved as UTF-8.";

/** How many of `bytes` are whole characters in `encoding` (UTF-8 for none). */
function wholeCharacters(bytes: Uint8Array, encoding?: string): number {
  if (encoding?.startsWith("utf-16")) {
    const units = bytes.length - (bytes.length % 2);
    // The first half of a pair waits for the second.
    return (bytes[units - (encoding === "utf-16le" ? 1 : 2)]! & 0xfc) === 0xd8 ? units - 2 : units;
  }
  for (let back = 1; back <= Math.min(4, bytes.length); back++) {
    const b = bytes[bytes.length - back]!;
    if ((b & 0xc0) === 0x80) continue;
    const length = b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : b >= 0xc0 ? 2 : 1;
    return length > back ? bytes.length - back : bytes.length;
  }
  return bytes.length;
}

/**
 * The file's Statewire host as one fetch handler (@alto-os/sdk/statewire's statewireFile): its state for the page at /sw, and
 * its MCP server for onMcp's request. Built once per LiveWorker, on its first request; `env` is the LiveWorker's.
 */
export const previewHost = (file: PreviewFile, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => PreviewHost(file), env, sql);
