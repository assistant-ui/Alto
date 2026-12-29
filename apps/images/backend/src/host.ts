// Images' Statewire host: the file's state for the page, its commands, and its MCP server for agents, all one instance,
// served by @alto-os/sdk/statewire's statewireFile (imagesHost). The original's bytes go beside it, part by part
// (alto-ui/original-host); everything done to it is kept as what was done (edits.ts), and each page draws the picture from
// both. So no command changes a pixel, and any of them comes off again.
//
//   State   { picture, look, strokes, marks, threads, drawn, here }   shared/picture.ts says what each is. drawn: which state of
//           the picture a page last drew for agents (shared/agent.ts drawnAs)
//   Page    begin, then each part (PUT /parts/<id>/<n>), then finish, which starts over on that picture; the rest by its name
//   Tools   below: each says itself what it does and takes
//   Events  changed     the picture, or something on it, from the page or an agent
//           commented   a comment or an answer
//
// Hooks come from "react", which this package's build (apps/static-app.vite.ts) and scripts/app-stub.mjs read as
// tap's react-shim, so a hook inside the resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type AltoClaims, type FileEvents, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { useEffect, useState } from "react";
import { tool, toolResult, useMcpEvent, useMcpServer } from "statewire/mcp";
import { asSeen } from "alto-ui/as-seen";
import { REACTIONS } from "alto-ui/file-rules";
import { Here, type OpenIn } from "alto-ui/here-host";
import type { Original } from "alto-ui/original";
import { begin, type Store } from "alto-ui/original-host";
import { DRAW, drawnAs, drawnOf, EDIT, editOf, PLACE, placeIn, tell, tellThreads, TOUCH, touchOf, WHERE, type DrawAsk, type EditAsk, type TouchAsk } from "../../shared/agent";
import { PLAIN, type Look, type Mark, type Note, type Size, type Stroke, type Thread } from "../../shared/picture";
import { idOf, idsOf, lookOf, markOf, placeOf, reject, sizeOf, strokeOf, wordsOf } from "./check";
import { MOST, type Edits } from "./edits";

/** The original, and how large it is in pixels. */
export type Picture = Original & Size;
export type State = { picture: Picture | null; look: Look; strokes: Stroke[]; marks: Mark[]; threads: Thread[]; drawn: string; here: OpenIn[] };
export type Commands = {
  begin(id: string, name: string, type: string, size: number): { id: string };
  /** `saw`: the id of the original there was for whoever puts this one in its place, "" for none (alto-ui/as-seen); another one put here since stays. */
  finish(id: string, full: Size, saw?: string): Picture;
  cancel(id: string): { canceled: string };
  /** Changes only the parts of the look that are named. */
  look(change: Partial<Look>): { done: true };
  /** Puts strokes there, each by the id the page gave it. */
  paint(strokes: Stroke[]): { done: true };
  unpaint(ids: string[]): { done: true };
  /** Puts marks there, or changes the ones with these ids. */
  mark(marks: Mark[]): { done: true };
  unmark(ids: string[]): { done: true };
  /** `agent`, here and in reply: an agent writes it for the person. */
  comment(place: { x: number; y: number; w?: number; h?: number }, id: string, text: string, agent?: boolean): { thread: string };
  reply(thread: string, id: string, text: string, agent?: boolean): { thread: string };
  edit(thread: string, note: string, text: string): { thread: string };
  /** Deletes an answer, or with the first one the thread. */
  drop(thread: string, note: string): { thread: string };
  resolve(thread: string, resolved: boolean): { thread: string };
  react(thread: string, note: string, emoji: string, on: boolean): { thread: string };
  /** The picture as this page draws it, small, for agents to look at. */
  drawn(as: string, data: string): { done: true };
};

/** The most answers in a thread, and the largest picture a page draws for agents, as base64. */
const MAX_NOTES = 200;
const MAX_DRAWN = 900_000;
/** How long an agent that looks waits for an open page to draw what was just changed. */
const DRAW_MS = 8000;

/** The file as the host reads and writes it. Images (index.ts) gives it. */
interface ImagesFile {
  store: Store;
  edits: Edits;
  /** The file's events (@alto-os/sdk/statewire's fileEvents): every change raises its own through it. */
  events: FileEvents;
}

const CHANGED = { type: "object", properties: { what: { type: "string", enum: ["picture", "edit", "touches", "marks"], description: "picture: another one is here. edit: its crop, size, colors or background. touches: fill, erase or restore. marks: what is drawn on it." } }, required: ["what"] } as const;
const COMMENTED = { type: "object", properties: { thread: { type: "string" }, note: { type: "string" }, text: { type: "string" }, by: { type: "object", properties: { user: { type: "string" }, agent: { type: "boolean" } } } }, required: ["thread", "note", "text", "by"] } as const;

const ImagesHost = resource((file: ImagesFile) => {
  const { store, edits, events } = file;
  const [state] = useStatewireState<State>(() => {
    const original = store.shown();
    const sheet = edits.sheet(original?.id);
    const here = original && sheet;
    return {
      picture: here ? { ...original, ...sheet.full } : null,
      look: sheet?.look ?? PLAIN,
      strokes: here ? edits.all("strokes") : [],
      marks: here ? edits.all("marks") : [],
      threads: here ? edits.all("threads") : [],
      drawn: (here && edits.drawn()?.rev) || "",
      here: [],
    };
  });
  const [here] = useState(() => new Here((now) => void (state.here = now)));
  const changed = useMcpEvent({ description: "The picture changed, or what is on it, from the page or an agent.", payload: CHANGED });
  const commented = useMcpEvent({ description: "A comment on the picture, or an answer to one, from the page or an agent.", payload: COMMENTED });
  const [emitChanged, emitCommented] = [changed.emit, commented.emit];
  useEffect(() => events.attach({ changed: emitChanged, commented: emitCommented }), [events, emitChanged, emitCommented]);

  const mayWrite = (who: unknown, what: string) => {
    if (!canWrite(who as Parameters<typeof canWrite>[0])) reject(`Only the file's owner and editors ${what}.`, "forbidden");
  };
  const picture = () => state.picture ?? reject("There is no picture here yet.", "nothing-here");
  /** Its list in the state, with this one in place of the one with its id, or after the others. */
  const put = <T extends { id: string }>(list: T[], thing: T): T[] => (list.some((one) => one.id === thing.id) ? list.map((one) => (one.id === thing.id ? thing : one)) : [...list, thing]);
  const threadOf = (id: unknown): Thread => state.threads.find((one) => one.id === id) ?? reject("This comment was deleted.", "not-found");
  const noteOf = (thread: Thread, id: unknown): Note => thread.notes.find((one) => one.id === id) ?? reject("This comment was deleted.", "not-found");
  const setThread = (thread: Thread) => {
    edits.put("threads", thread);
    state.threads = put(state.threads, thread);
    return { thread: thread.id };
  };
  const byOf = ({ caller }: { caller: { auth?: string | null; claims: unknown } }, agent?: boolean) => {
    const { session, client } = caller.claims as AltoClaims;
    return { user: caller.auth ?? "", agent: agent === true || !!(session ?? client) };
  };

  const commands = useStatewireCommands({
    async begin(id: string, name: string, type: string, size: number) {
      mayWrite(this, "put a picture here");
      if (typeof type !== "string" || !/^image\/(png|jpeg|webp|gif|avif)$/.test(type)) reject("This isn't a picture Images can keep.", "not-a-picture");
      return begin(store, id, name, type, size);
    },
    finish(id: string, full: Size, saw?: string) {
      mayWrite(this, "put a picture here");
      const there = state.picture;
      if (there?.id === id) return there;
      if (!asSeen(there?.id ?? "", saw)) reject("Someone has put another picture here since, so it stays.", "changed");
      const size = sizeOf(full);
      const original = store.finish(id);
      edits.start(original.id, size);
      state.look = PLAIN;
      state.strokes = [];
      state.marks = [];
      state.threads = [];
      state.drawn = "";
      state.picture = { ...original, ...size };
      events.emit("changed", { what: "picture" }, this.caller);
      return { ...original, ...size };
    },
    async cancel(id: string) {
      mayWrite(this, "put a picture here");
      await store.cancel(idOf(id));
      return { canceled: id };
    },
    look(change: Partial<Look>) {
      mayWrite(this, "change the picture");
      const { w, h } = picture();
      state.look = { ...state.look, ...lookOf(change, { w, h }) };
      edits.look(state.look);
      events.emit("changed", { what: "edit" }, this.caller);
      return { done: true as const };
    },
    paint(sent: Stroke[]) {
      mayWrite(this, "change the picture");
      picture();
      const strokes = (Array.isArray(sent) ? sent : []).map(strokeOf);
      if (state.strokes.length + strokes.length > MOST.strokes) reject(`A picture has at most ${MOST.strokes} strokes. Undo some first.`, "full");
      for (const stroke of strokes) edits.put("strokes", stroke);
      state.strokes = edits.all("strokes");
      events.emit("changed", { what: "touches" }, this.caller);
      return { done: true as const };
    },
    unpaint(ids: string[]) {
      mayWrite(this, "change the picture");
      edits.take(idsOf(ids));
      state.strokes = edits.all("strokes");
      events.emit("changed", { what: "touches" }, this.caller);
      return { done: true as const };
    },
    mark(sent: Mark[]) {
      mayWrite(this, "draw on the picture");
      picture();
      const marks = (Array.isArray(sent) ? sent : []).map(markOf);
      if (state.marks.length + marks.length > MOST.marks) reject(`A picture has at most ${MOST.marks} marks. Remove some first.`, "full");
      for (const mark of marks) edits.put("marks", mark);
      state.marks = edits.all("marks");
      events.emit("changed", { what: "marks" }, this.caller);
      return { done: true as const };
    },
    unmark(ids: string[]) {
      mayWrite(this, "draw on the picture");
      edits.take(idsOf(ids));
      state.marks = edits.all("marks");
      events.emit("changed", { what: "marks" }, this.caller);
      return { done: true as const };
    },
    comment(place: { x: number; y: number; w?: number; h?: number }, sent: string, text: string, agent?: boolean) {
      mayWrite(this, "comment");
      picture();
      const id = idOf(sent);
      if (state.threads.some((one) => one.id === id)) return { thread: id };
      if (state.threads.length >= MOST.threads) reject(`A picture has at most ${MOST.threads} comments. Delete some first.`, "full");
      const note: Note = { id, by: byOf(this, agent), at: Date.now(), text: wordsOf(text), reactions: [] };
      events.emit("commented", { thread: id, note: id, text: note.text, by: note.by }, this.caller);
      return setThread({ id, ...placeOf(place?.x, place?.y, place?.w, place?.h), resolved: false, notes: [note] });
    },
    reply(thread: string, sent: string, text: string, agent?: boolean) {
      mayWrite(this, "comment");
      const to = threadOf(thread);
      const id = idOf(sent);
      if (to.notes.some((one) => one.id === id)) return { thread };
      if (to.notes.length >= MAX_NOTES) reject(`A comment has at most ${MAX_NOTES} answers.`, "full");
      const note: Note = { id, by: byOf(this, agent), at: Date.now(), text: wordsOf(text), reactions: [] };
      events.emit("commented", { thread, note: id, text: note.text, by: note.by }, this.caller);
      return setThread({ ...to, notes: [...to.notes, note] });
    },
    edit(thread: string, id: string, text: string) {
      mayWrite(this, "comment");
      const to = threadOf(thread);
      const note = noteOf(to, id);
      if (note.by.user !== this.caller.auth) reject("Only who wrote a comment changes it.", "forbidden");
      return setThread({ ...to, notes: put(to.notes, { ...note, text: wordsOf(text), edited: true as const }) });
    },
    drop(thread: string, id: string) {
      mayWrite(this, "comment");
      const to = state.threads.find((one) => one.id === thread);
      const note = to?.notes.find((one) => one.id === id);
      // Gone already: the same command again.
      if (!to || !note) return { thread };
      if (note.by.user !== this.caller.auth && !(this.caller.claims as AltoClaims).roles.includes("owner")) reject("Only who wrote a comment, and the file's owner, delete it.", "forbidden");
      if (to.notes[0]!.id !== id) return setThread({ ...to, notes: to.notes.filter((one) => one.id !== id) });
      edits.take([thread]);
      state.threads = state.threads.filter((one) => one.id !== thread);
      return { thread };
    },
    resolve(thread: string, resolved: boolean) {
      mayWrite(this, "resolve comments");
      return setThread({ ...threadOf(thread), resolved: resolved === true });
    },
    react(thread: string, id: string, emoji: string, on: boolean) {
      mayWrite(this, "comment");
      if (!REACTIONS.includes(emoji)) reject("That isn't one of the reactions.", "invalid");
      const to = threadOf(thread);
      const note = noteOf(to, id);
      const me = this.caller.auth ?? "";
      const users = (note.reactions.find((one) => one.emoji === emoji)?.users ?? []).filter((user) => user !== me);
      if (on) users.push(me);
      const reactions = REACTIONS.flatMap((one) => (one === emoji ? (users.length ? [{ emoji, users }] : []) : note.reactions.filter((was) => was.emoji === one)));
      return setThread({ ...to, notes: put(to.notes, { ...note, reactions }) });
    },
    drawn(as: string, data: string) {
      mayWrite(this, "change the picture");
      if (typeof data !== "string" || data.length > MAX_DRAWN || !/^[\w+/]+=*$/.test(data)) reject("This isn't a small JPEG.", "invalid");
      // Drawn of a picture that has changed since: the next one comes.
      if (as !== asNow()) return { done: true as const };
      edits.draw(as, data);
      state.drawn = as;
      return { done: true as const };
    },
  });

  const asNow = () => (state.picture ? drawnAs(state.picture.id, state.look, state.strokes, state.marks) : "");
  const now = () => {
    const { w, h } = picture();
    return { look: state.look, full: { w, h } };
  };
  const mcp = useMcpServer({
    name: "images",
    instructions: `One picture, and what was done to it: people see it change as you do. look shows it, info says what was done. edit crops, turns, resizes, adjusts it and takes its background away; touch fills in, erases or restores a part under a brush; draw puts lines, arrows, boxes and words on it. None of that touches the original: undraw, untouch and edit take it off again. ${WHERE} People point with comments at what they want: comments reads them, comment answers or adds one, resolve settles one. wait_for_events waits for commented and changed. A picture is put here by a person, on the page.`,
    tools: {
      info: tool({
        description: "The picture's name and size in pixels as it shows, what was done to it (edits, touches, marks), and how many comments are open. picture is null when there is none yet.",
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: () => ({ picture: state.picture && { name: state.picture.name, type: state.picture.type, ...tell(now(), { strokes: state.strokes, marks: state.marks, threads: state.threads }) } }),
      }),
      look: tool({
        description: "Shows the picture as it is now, with everything done to it, at most 1280 pixels on its longer side. White is under what is see-through. An open page draws it: right after a change this waits for that a moment, and says so when what it shows is from before.",
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: async () => {
          picture();
          for (let waited = 0; state.drawn !== asNow() && state.here.some((page) => page.write) && waited < DRAW_MS; waited += 250) await new Promise((done) => setTimeout(done, 250));
          const drawn = edits.drawn() ?? reject("No page has drawn this picture yet. Ask a person who can edit the file to open it, then look again.", "not-drawn");
          const current = drawn.rev === asNow();
          const says = { current, ...(!current && { note: "This is from before the last change. A page of somebody who can edit the file has to be open to draw it." }) };
          return toolResult({ content: [{ type: "image", data: drawn.data, mimeType: "image/jpeg" }, { type: "text", text: JSON.stringify(says) }], structuredContent: says });
        },
      }),
      edit: tool({
        description: `${EDIT.description} Answers info's picture as it is then.`,
        parameters: EDIT.schema,
        execute: async (ask, { caller }) => {
          const change = editOf(ask as EditAsk, now());
          if (Object.keys(change).length) await commands.as(caller).look(change);
          return tell(now(), { strokes: state.strokes, marks: state.marks, threads: state.threads });
        },
      }),
      touch: tool({
        description: TOUCH.description,
        parameters: TOUCH.schema,
        execute: async (ask, { caller }) => {
          const stroke = touchOf(ask as unknown as TouchAsk, now(), crypto.randomUUID());
          await commands.as(caller).paint([stroke]);
          return { id: stroke.id };
        },
      }),
      untouch: tool({
        description: "Takes off what touch did, or a person's brush, by the ids info lists under touches.",
        parameters: { type: "object", properties: { ids: { type: "array", items: { type: "string" } } }, required: ["ids"] },
        annotations: { idempotentHint: true },
        execute: ({ ids }, { caller }) => commands.as(caller).unpaint(ids),
      }),
      draw: tool({
        description: DRAW.description,
        parameters: DRAW.schema,
        execute: async ({ marks }, { caller }) => {
          const drawn = (marks as unknown as DrawAsk[]).map((mark) => drawnOf(mark, now(), crypto.randomUUID()));
          await commands.as(caller).mark(drawn);
          return { ids: drawn.map(({ id }) => id) };
        },
      }),
      undraw: tool({
        description: "Removes marks by the ids draw answered or info lists under marks.",
        parameters: { type: "object", properties: { ids: { type: "array", items: { type: "string" } } }, required: ["ids"] },
        annotations: { idempotentHint: true },
        execute: ({ ids }, { caller }) => commands.as(caller).unmark(ids),
      }),
      comments: tool({
        description: `The open comments, or all with resolved true: where each is on the picture, and its notes, the first one and its answers. ${WHERE}`,
        parameters: { type: "object", properties: { resolved: { type: "boolean" } } },
        annotations: { readOnlyHint: true },
        execute: ({ resolved }) => ({ threads: state.picture ? tellThreads(state.threads.filter((one) => resolved || !one.resolved), now()) : [] }),
      }),
      comment: tool({
        description: `Writes a comment on a place of the picture (x and y), or with \`thread\` answers one. ${WHERE} Answers its thread.`,
        parameters: { type: "object", properties: { text: { type: "string" }, thread: { type: "string" }, ...PLACE }, required: ["text"] },
        execute: ({ text, thread, x, y, width, height }, { caller }) => {
          const id = crypto.randomUUID();
          if (thread) return commands.as(caller).reply(thread, id, text, true);
          if (x === undefined || y === undefined) return reject("Say where: x and y, or the thread this answers.", "invalid");
          return commands.as(caller).comment(placeIn({ x, y, width, height }, now()), id, text, true);
        },
      }),
      resolve: tool({
        description: "Settles a comment, by its thread: it leaves the picture. resolved false opens it again.",
        parameters: { type: "object", properties: { thread: { type: "string" }, resolved: { type: "boolean" } }, required: ["thread"] },
        annotations: { idempotentHint: true },
        execute: ({ thread, resolved }, { caller }) => commands.as(caller).resolve(thread, resolved ?? true),
      }),
    },
    events: { changed, commented },
    eventStore: events.store,
  });
  return {
    state,
    commands,
    mcp,
    contextChanged: (_protocol: string, said: Readonly<Record<string, unknown>>, attach: StatewireHost.Attach) => here.came(said, attach, canWrite((attach.caller.claims as AltoClaims).roles)),
    detached: (attach: StatewireHost.Attach) => here.left(attach),
  };
});

/**
 * The file's Statewire host as one fetch handler (@alto-os/sdk/statewire's statewireFile): its state for the page at /sw, and
 * its MCP server for onMcp's request. Built once per LiveWorker, on its first request; `env` is the LiveWorker's.
 */
export const imagesHost = (file: ImagesFile, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => ImagesHost(file), env, sql);
