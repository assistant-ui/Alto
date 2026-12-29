// Preview's Statewire host: the file's state for the page, its commands, and its MCP server for agents, all one
// instance, served by @alto-os/sdk/statewire's statewireFile (previewHost). The state is what the original is; its bytes
// go beside it, part by part (index.ts), into the file's store (store.ts).
//
//   State   { original: { id, name, type, size, at } | null }
//   Page    begin, then each part (PUT /parts/<id>/<n>), then finish, which shows it to everyone; cancel; rename
//   Tools   below: each says itself what it does and takes
//   Events  replaced   another original is shown, from the page or an agent
//
// Hooks come from "react", which this package's build (apps/static-app.vite.ts) and scripts/app-stub.mjs read as
// tap's react-shim, so a hook inside the resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type FileEvents, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { StatewireReject, useStatewireCommands, useStatewireState } from "statewire/host";
import { useEffect } from "react";
import { tool, useMcpEvent, useMcpServer } from "statewire/mcp";
import { asSeen, markOf, notDone, SHOWN } from "alto-ui/as-seen";
import { kindOf } from "alto-ui/file-kinds";
import { BAD_NAME, isName, MAX_BYTES, mayRename, PART, type Original, type Saw } from "../../shared/original";
import type { Store } from "./store";

export type State = { original: Original | null };
export type Commands = {
  begin(id: string, name: string, type: string, size: number): { id: string };
  /** `saw`: the id of the original there was for whoever puts this one in its place, "" for none (alto-ui/as-seen); another one put here since stays. */
  finish(id: string, saw?: string): Original;
  cancel(id: string): { canceled: string };
  /** `saw`: the original it was for them, its id and name; one that has another by now keeps it. */
  rename(name: string, saw?: Saw): { name: string };
};

const ID = /^[A-Za-z0-9-]{8,40}$/;
const TYPE = /^[\w.+-]+\/[\w.+-]+$/;
/** The most one read answers, in bytes: about what an agent takes in at once. */
const MAX_READ = 100_000;

const reject = (message: string, code: string): never => {
  throw new StatewireReject(message, { code });
};

function nameOf(name: unknown): string {
  const text = typeof name === "string" ? name.trim() : "";
  if (!isName(text)) reject(BAD_NAME, "bad-name");
  return text;
}
const idOf = (id: unknown): string => (typeof id === "string" && ID.test(id) ? id : reject("An upload's id is 8 to 40 letters, digits or dashes.", "bad-id"));

interface PreviewFile {
  store: Store;
  /** The file's events (@alto-os/sdk/statewire's fileEvents): every change raises its own through it. */
  events: FileEvents;
  /** Shows an original that didn't come through a command (index.ts), once the host is built. */
  show?: (now: Original) => void;
}

/** Makes room for an original on its way, once what is said of it is right. */
export async function begin(store: Store, id: unknown, name: unknown, type: unknown, size: unknown): Promise<{ id: string }> {
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size <= 0) return reject("This file is empty.", "empty");
  if (size > MAX_BYTES) reject(`A file is at most ${MAX_BYTES / PART} MB.`, "too-big");
  const at = idOf(id);
  await store.begin({ id: at, name: nameOf(name), type: typeof type === "string" && TYPE.test(type) ? type : "application/octet-stream", size, at: Date.now() });
  return { id: at };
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
  const [state] = useStatewireState<State>(() => ({ original: file.store.shown() }));
  const replaced = useMcpEvent({ description: "Another original is shown, from the page or an agent.", payload: INFO });
  const { emit } = replaced;
  useEffect(() => file.events.attach({ replaced: emit }), [file, emit]);
  useEffect(() => {
    file.show = (now) => void (state.original = now);
    return () => void (file.show = undefined);
  }, [file, state]);

  const commands = useStatewireCommands({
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
  });

  /** Refuses an agent's write unless what is here is still what it read (`rev`; none where nothing is), with what is here now. */
  const asRead = async (rev: string | undefined) => {
    const o = state.original;
    if ((rev ?? "") === (o?.id ?? "")) return;
    if (!o) return reject("The file you read isn't here any more. Nothing was written. To put yours here, write without a rev.", "stale");
    const kind = kindOf(o.name, o.type);
    const is = `${o.name} (${kind}, ${o.size} bytes)`;
    // Of another kind that is all read could say. Words that can't be had, as another file comes just then, are as good as too long.
    const words = kind !== "text" && kind !== "table" ? is : o.size > SHOWN ? "" : await file.store.bytes(0, o.size).then((all) => `${is}\n\n${new TextDecoder().decode(all)}`, () => "");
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
        description: `The words of a text or a table (kind text or table), from byte \`from\` (0 unless given), up to ${MAX_READ} bytes at a time. Answers next, the byte to read on from, while there is more, and part_of, to send along with it. The last part has its rev, which write asks for. Other kinds have no words to read here.`,
        parameters: { type: "object", properties: { from: { type: "integer", minimum: 0 }, bytes: { type: "integer", minimum: 4, maximum: MAX_READ }, part_of: { type: "string", description: "With from: what the part before answered." } } },
        annotations: { readOnlyHint: true },
        execute: async ({ from = 0, bytes = MAX_READ, part_of }: { from?: number; bytes?: number; part_of?: string }) => {
          const o = state.original ?? reject("There is no file here yet.", "nothing-here");
          const kind = kindOf(o.name, o.type);
          if (kind !== "text" && kind !== "table") reject(`${o.name} is ${kind === "other" ? "not text" : `a file of kind ${kind}`}: only a text or a table can be read here.`, "not-text");
          if (!Number.isSafeInteger(from) || from < 0 || !Number.isSafeInteger(bytes) || bytes < 4 || bytes > MAX_READ) reject(`from counts from 0, and bytes is 4 to ${MAX_READ}.`, "bad-range");
          // Says that all before `at` was read, of this very file.
          const upTo = (at: number) => markOf([o.id, at]);
          if (part_of !== undefined && part_of !== upTo(from)) reject("This isn't where the part before ended, or somebody has put another file here since. Read it from the beginning.", "stale");
          const all = await file.store.bytes(from, from + bytes);
          const more = from + all.length < o.size;
          // A character cut in two at the end is the next read's.
          const whole = more ? wholeCharacters(all) : all.length;
          const text = new TextDecoder().decode(all.subarray(0, whole));
          // The rev goes only to whoever has had all of it.
          const had = from === 0 || part_of !== undefined;
          return more ? { text, next: from + whole, ...(had && { part_of: upTo(from + whole) }) } : { text, ...(had && { rev: o.id }) };
        },
      }),
      write: tool({
        description: `Puts a text or a table here, in place of what is there, which is gone for everyone on the file. name's extension picks the viewer: notes.md, data.csv, main.py. Up to 1 MB. \`rev\`: the one read or write answered for what is there, or info where it is no text; none where nothing is. Refused where somebody has put another there since, with what that is. Answers what is there now, with its rev.`,
        parameters: { type: "object", properties: { name: { type: "string" }, text: { type: "string" }, rev: { type: "string" } }, required: ["name", "text"] },
        annotations: { destructiveHint: true },
        execute: async ({ name, text, rev }: { name: string; text: string; rev?: string }, { caller }) => {
          const kind = kindOf(nameOf(name), "");
          if (kind !== "text" && kind !== "table") reject("write takes a text or a table: a name such as notes.md, data.csv or main.py.", "not-text");
          const bytes = new TextEncoder().encode(text);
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
        parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
        annotations: { idempotentHint: true },
        execute: ({ name }: { name: string }, { caller }) => commands.as(caller).rename(name),
      }),
    },
    events: { replaced },
    eventStore: file.events.store,
  });
  return { state, commands, mcp };
});

/** How many of `bytes` are whole UTF-8 characters. */
function wholeCharacters(bytes: Uint8Array): number {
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
