// Preview's Statewire host: the file's state for the page, its commands, and its MCP server for agents, all one
// instance, served by @alto-os/sdk/statewire's statewireFile (previewHost). The state is what the original is; its bytes
// go beside it, part by part (index.ts), into the file's store (store.ts).
//
//   State   { original: { id, name, type, size, at } | null }
//   Page    begin, then each part (PUT /parts/<id>/<n>), then finish, which shows it to everyone; cancel; rename
//   Tools   info {}                  anyone on the file: what the original is
//           read { from?, bytes? }   anyone: the words of a text or a table, a stretch at a time
//           write { name, text }     owner, editor: a text or a table in place of what is there
//           rename { name }          owner, editor
//           wait_for_events { names?, cursor? }   statewire's: waits for `replaced`
//   Events  replaced   another original is shown, from the page or an agent
//
// Hooks come from "react", which this package's build (apps/static-app.vite.ts) and scripts/app-stub.mjs read as
// tap's react-shim, so a hook inside the resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type FileEvents, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { StatewireReject, useStatewireCommands, useStatewireState } from "statewire/host";
import { useEffect } from "react";
import { tool, useMcpEvent, useMcpServer } from "statewire/mcp";
import { kindOf } from "./kinds";
import { MAX_BYTES, PART, type Original, type Store } from "./store";

export type State = { original: Original | null };
export type Commands = {
  begin(id: string, name: string, type: string, size: number): { id: string };
  finish(id: string): Original;
  cancel(id: string): { canceled: string };
  rename(name: string): { name: string };
};

const ID = /^[A-Za-z0-9-]{8,40}$/;
const TYPE = /^[\w.+-]+\/[\w.+-]+$/;
const MAX_NAME = 200;
/** The most one read answers, in bytes: about what an agent takes in at once. */
const MAX_READ = 100_000;

const reject = (message: string, code: string): never => {
  throw new StatewireReject(message, { code });
};

function nameOf(name: unknown): string {
  const text = typeof name === "string" ? name.trim() : "";
  if (!text || text.length > MAX_NAME || /[/\\\p{Cc}]/u.test(text)) reject(`A name is 1 to ${MAX_NAME} characters, without slashes.`, "bad-name");
  return text;
}
const idOf = (id: unknown): string => (typeof id === "string" && ID.test(id) ? id : reject("An upload's id is 8 to 40 letters, digits or dashes.", "bad-id"));

interface PreviewFile {
  store: Store;
  /** The file's events (@alto-os/sdk/statewire's fileEvents): every change raises its own through it. */
  events: FileEvents;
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
const infoOf = ({ name, type, size, at }: Original) => ({ name, kind: kindOf(name, type), type, size, at });

const PreviewHost = resource((file: PreviewFile) => {
  const [state] = useStatewireState<State>(() => ({ original: file.store.shown() }));
  const replaced = useMcpEvent({ description: "Another original is shown, from the page or an agent.", payload: INFO });
  const { emit } = replaced;
  useEffect(() => file.events.attach({ replaced: emit }), [file, emit]);

  const commands = useStatewireCommands({
    async begin(id: string, name: string, type: string, size: number) {
      if (!canWrite(this)) reject("Only the file's owner and editors put a file here.", "forbidden");
      if (!Number.isSafeInteger(size) || size <= 0) reject("This file is empty.", "empty");
      if (size > MAX_BYTES) reject(`A file is at most ${MAX_BYTES / PART} MB.`, "too-big");
      await file.store.begin({ id: idOf(id), name: nameOf(name), type: typeof type === "string" && TYPE.test(type) ? type : "application/octet-stream", size, at: Date.now() });
      return { id };
    },
    finish(id: string) {
      if (!canWrite(this)) reject("Only the file's owner and editors put a file here.", "forbidden");
      const before = state.original?.id;
      const now = file.store.finish(idOf(id));
      state.original = now;
      if (now.id !== before) file.events.emit("replaced", infoOf(now), this.caller);
      return now;
    },
    async cancel(id: string) {
      if (!canWrite(this)) reject("Only the file's owner and editors put a file here.", "forbidden");
      await file.store.cancel(idOf(id));
      return { canceled: id };
    },
    rename(name: string) {
      if (!canWrite(this)) reject("Only the file's owner and editors rename it.", "forbidden");
      if (!state.original) reject("There is no file here yet.", "nothing-here");
      const text = nameOf(name);
      state.original = file.store.rename(text);
      return { name: text };
    },
  });

  const mcp = useMcpServer({
    name: "preview",
    instructions: "One original file (a PDF, a video, audio, a picture, a table or text) that people see in a viewer made for its kind. info says what it is, read reads the words of a text or a table, write puts a text or a table in its place, rename renames it. Other kinds are put here by a person, on the page. wait_for_events waits for replaced: another original is shown.",
    tools: {
      info: tool({
        description: "What the original is: its name, kind, media type, size and when it was put here. original is null when there is none yet.",
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: () => ({ original: state.original ? infoOf(state.original) : null }),
      }),
      read: tool({
        description: `The words of a text or a table (kind text or table), from byte \`from\` (0 unless given), up to ${MAX_READ} bytes at a time. Answers next, the byte to read on from, while there is more. Other kinds have no words to read here.`,
        parameters: { type: "object", properties: { from: { type: "integer", minimum: 0 }, bytes: { type: "integer", minimum: 4, maximum: MAX_READ } } },
        annotations: { readOnlyHint: true },
        execute: async ({ from = 0, bytes = MAX_READ }: { from?: number; bytes?: number }) => {
          const o = state.original ?? reject("There is no file here yet.", "nothing-here");
          const kind = kindOf(o.name, o.type);
          if (kind !== "text" && kind !== "table") reject(`${o.name} is ${kind === "other" ? "not text" : `a file of kind ${kind}`}: only a text or a table can be read here.`, "not-text");
          if (!Number.isSafeInteger(from) || from < 0 || !Number.isSafeInteger(bytes) || bytes < 4 || bytes > MAX_READ) reject(`from counts from 0, and bytes is 4 to ${MAX_READ}.`, "bad-range");
          const all = await file.store.bytes(from, from + bytes);
          const more = from + all.length < o.size;
          // A character cut in two at the end is the next read's.
          const whole = more ? wholeCharacters(all) : all.length;
          return { text: new TextDecoder().decode(all.subarray(0, whole)), ...(more && { next: from + whole }) };
        },
      }),
      write: tool({
        description: `Puts a text or a table here, in place of what is there, which is gone for everyone on the file. name's extension picks the viewer: notes.md, data.csv, main.py. Up to 1 MB. Answers what is there now.`,
        parameters: { type: "object", properties: { name: { type: "string" }, text: { type: "string" } }, required: ["name", "text"] },
        annotations: { destructiveHint: true },
        execute: async ({ name, text }: { name: string; text: string }, { caller }) => {
          const kind = kindOf(nameOf(name), "");
          if (kind !== "text" && kind !== "table") reject("write takes a text or a table: a name such as notes.md, data.csv or main.py.", "not-text");
          const bytes = new TextEncoder().encode(text);
          if (bytes.length > PART) reject("write takes at most 1 MB.", "too-big");
          const id = crypto.randomUUID();
          const as = commands.as(caller);
          await as.begin(id, name, kind === "table" ? "text/csv" : "text/plain", bytes.length);
          await file.store.put(id, 0, bytes.buffer as ArrayBuffer);
          return { original: infoOf(await as.finish(id)) };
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
