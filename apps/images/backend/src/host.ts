// Images' Statewire host: the file's state for the page, its commands, and its MCP server for agents, all one instance,
// served by @alto-os/sdk/statewire's statewireFile (imagesHost). The original's bytes go beside it, part by part
// (alto-ui/original-host); everything done to it is kept as what was done, and each page draws the picture from
// both. So no command changes a pixel, and any of them comes off again.
//
//   State   { picture, versions, look, strokes, marks, threads, drawn, here }   The picture's types say what each is. versions: this
//           picture and the ones before it. drawn: which state of the picture a page last drew for agents (drawnAs)
//   Page    begin, then each part (PUT /parts/<id>/<n>), then finish, which goes on with that picture and keeps the one before
//           it, with all that was done to it, for show; the rest by its name
//   Tools   imagesMcpTools: each says itself what it does and takes
//   Events  changed     the picture, or something on it, from the page or an agent
//           commented   a comment or an answer, and again when its words are changed
//
// Hooks come from "react", which this package's build and `pnpm app:stub` read as
// tap's react-shim, so a hook inside the resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type AltoClaims, type FileEvents, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { useEffect, useState } from "react";
import { useMcpEvent, useMcpServer } from "statewire/mcp";
import { asSeen, leftOf } from "alto-ui/as-seen";
import { REACTIONS } from "alto-ui/file-rules";
import { Here, type OpenIn } from "alto-ui/here-host";
import { layComment, type CommentEdit } from "alto-ui/lay";
import type { Original } from "alto-ui/original";
import { PART } from "alto-ui/original";
import { begin, type Store } from "alto-ui/original-host";
import { drawnAs } from "../../shared/agent";
import { carried, KEPT, MAX_TEXT, PLAIN, type Look, type Mark, type Note, type Size, type Stroke, type Thread } from "../../shared/picture";
import { idOf, idsOf, lookOf, markOf, placeOf, reject, sizeOf, strokeOf, wordsOf } from "./check";
import { MOST, type Edits } from "./edits";
import { imagesMcpTools, MCP_INSTRUCTIONS } from "./mcp";
import type { Atomic } from "../../../shared/statewire-app";
import { wholeCommands } from "../../../shared/whole-commands";

/** The original and its pixel dimensions. On arrival, source tells pages how marks came along. */
export type Picture = Original & Size & { source?: { id: string; look: Look } };
/** A picture the file shows, or showed before. */
type Version = Pick<Original, "id" | "name" | "at">;
export type State = { picture: Picture | null; versions: Version[]; look: Look; strokes: Stroke[]; marks: Mark[]; threads: Thread[]; drawn: string; here: OpenIn[] };
export type Commands = {
  begin(id: string, name: string, type: string, size: number): { id: string };
  /**
   * Repeating a saved id returns that picture without changing which version is shown.
   * `saw`: the id of the original there was for whoever puts this one in its place, "" for none (alto-ui/as-seen); another one put here since stays.
   * `from`: the original this one was made out of, as it showed: the marks and comments on it go along.
   * `sent`: the look the model was shown, which an Undo while it worked doesn't change. Without it, the one it has now.
   */
  finish(id: string, full: Size, saw?: string, from?: string, sent?: Partial<Look>): Picture;
  cancel(id: string): { canceled: string };
  /** Shows a version again, as it was left. */
  show(id: string): { done: true };
  /**
   * Deletes the versions with the ids `saw`, those the question was about; with one of them shown since, none goes. A page
   * from before this names the one that was shown, and every other goes, or names nothing, and all that aren't shown go.
   */
  forget(saw?: string | string[]): { done: true };
  /**
   * Changes only the parts of the look that are named.
   * `of`, here and below: the id of the original this was done to, which goes there also when another one is shown by then. Without it, the one that is shown.
   */
  look(change: Partial<Look>, of?: string): { done: true };
  /** Puts strokes there, each by the id the page gave it. */
  paint(strokes: Stroke[], of?: string): { done: true };
  unpaint(ids: string[], of?: string): { done: true };
  /** Puts marks there, or changes the ones with these ids. */
  mark(marks: Mark[], of?: string): { done: true };
  unmark(ids: string[], of?: string): { done: true };
  /** `agent`, here and in reply: an agent writes it for the person. */
  comment(place: { x: number; y: number; w?: number; h?: number }, id: string, text: string, agent?: boolean, of?: string): { thread: string };
  reply(thread: string, id: string, text: string, agent?: boolean): { thread: string };
  edit(thread: string, edit: CommentEdit): { thread: string };
  /** Deletes an answer, or with the first one the thread: not where somebody answered since the page saw the notes `saw` in it (alto-ui/as-seen). */
  drop(thread: string, note: string, saw?: string[]): { thread: string };
  resolve(thread: string, resolved: boolean): { thread: string };
  react(thread: string, note: string, emoji: string, on: boolean): { thread: string };
  /** The picture as this page draws it, small, for agents to look at. */
  drawn(as: string, data: string): { done: true };
};

/** The most answers in a thread, and the largest picture a page draws for agents, as base64. */
const MAX_NOTES = 200;
const MAX_DRAWN = 900_000;
/** The versions a file keeps besides the one it shows. */
const KEEP = { count: 20, bytes: 200 * PART };

/** The file as the host reads and writes it. Images gives it. */
interface ImagesFile {
  store: Store;
  edits: Edits;
  /** The file's events (@alto-os/sdk/statewire's fileEvents): every change raises its own through it. */
  events: FileEvents;
  atomic: Atomic;
}

const CHANGED = { type: "object", properties: { what: { type: "string", enum: ["picture", "edit", "touches", "marks"], description: "picture: another one is here. edit: its crop, size, colors or background. touches: fill, erase or restore. marks: what is drawn on it." } }, required: ["what"] } as const;
const COMMENTED = { type: "object", properties: { thread: { type: "string" }, note: { type: "string" }, text: { type: "string" }, by: { type: "object", properties: { user: { type: "string" }, agent: { type: "boolean" } } } }, required: ["thread", "note", "text", "by"] } as const;

const ImagesHost = resource((file: ImagesFile) => {
  const { store, edits, events } = file;
  /** A picture as the file has it, the one that is shown unless another is named. */
  const kept = (original = store.shown()): Omit<State, "here"> => {
    const sheet = edits.open(original?.id);
    const here = original && sheet;
    return {
      picture: here ? { ...original, ...sheet.full } : null,
      versions: here ? [original, ...store.kept()].sort((a, b) => b.at - a.at).map(({ id, name, at }) => ({ id, name, at })) : [],
      look: sheet?.look ?? PLAIN,
      strokes: here ? edits.all("strokes") : [],
      marks: here ? edits.all("marks") : [],
      threads: here ? edits.all("threads") : [],
      drawn: (here && edits.drawn()?.rev) || "",
    };
  };
  const [state, ctl] = useStatewireState<State>(() => ({ ...kept(), here: [] }));
  const [here] = useState(() => new Here((now) => void (state.here = now)));
  const changed = useMcpEvent({ description: "The picture changed, or what is on it, from the page or an agent.", payload: CHANGED });
  const commented = useMcpEvent({ description: "A comment on the picture, an answer to one, or new words in either (the same note again), from the page or an agent.", payload: COMMENTED });
  const [emitChanged, emitCommented] = [changed.emit, commented.emit];
  useEffect(() => events.attach({ changed: emitChanged, commented: emitCommented }), [events, emitChanged, emitCommented]);

  const mayWrite = (who: unknown, what: string) => {
    if (!canWrite(who as Parameters<typeof canWrite>[0])) reject(`Only the file's owner and editors ${what}.`, "forbidden");
  };
  const picture = () => state.picture ?? reject("There is no picture here yet.", "nothing-here");
  /** What a command changes: the state, or a version that isn't shown, as the file has it. `edits` is about that one from here on. */
  const onto = (of = picture().id): Omit<State, "here"> => {
    if (of !== state.picture?.id) return kept(store.kept().find(({ id }) => id === of) ?? reject("This version was deleted.", "not-found"));
    edits.open(of);
    return state;
  };
  /** A thread's notes, with this one in place of the one with its id. */
  const put = (notes: Note[], note: Note): Note[] => notes.map((one) => (one.id === note.id ? note : one));
  /**
   * The state has the file's list again after the ones with these ids changed. Only they go to the pages, not with each new
   * stroke the hundreds there are. Of a version that isn't shown the state has none.
   */
  const follow = (on: Omit<State, "here">, list: "strokes" | "marks" | "threads", changed: string[]) => {
    if (on !== state) return;
    const now = edits.all(list);
    if (changed.length >= now.length) return void ctl.apply([{ op: "replace", path: [list], value: now }]);
    const ids = new Set(changed);
    const were = ctl.snapshot()[list].map((one) => one.id);
    const stay = new Set(now.map((one) => one.id));
    const gone = were.flatMap((id, i) => (stay.has(id) ? [] : [i])).reverse();
    const there = new Set(were);
    ctl.apply([
      ...gone.map((i) => ({ op: "remove" as const, path: [list, i] })),
      // In the file's order: one that was taken off comes back where it was.
      ...now.flatMap((value, i) => (ids.has(value.id) ? [{ op: there.has(value.id) ? ("replace" as const) : ("add" as const), path: [list, i], value }] : [])),
    ]);
  };
  const threadOf = (id: unknown): Thread => onto(edits.whose(id)).threads.find((one) => one.id === id) ?? reject("This comment was deleted.", "not-found");
  const noteOf = (thread: Thread, id: unknown): Note => thread.notes.find((one) => one.id === id) ?? reject("This comment was deleted.", "not-found");
  const setThread = (thread: Thread, on = onto(edits.whose(thread.id))) => {
    edits.put("threads", thread);
    follow(on, "threads", [thread.id]);
    return { thread: thread.id };
  };
  const byOf = ({ caller }: { caller: { auth?: string | null; claims: unknown } }, agent?: boolean) => {
    const { session, client } = caller.claims as AltoClaims;
    return { user: caller.auth ?? "", agent: agent === true || !!(session ?? client) };
  };

  /** Lets go of what was done to pictures the file no longer has. Which it has, the store says, at this moment: one kept while something else was waited for is among them. */
  const prune = () => edits.prune([store.shown(), ...store.kept()].flatMap((one) => (one ? one.id : [])));

  const commands = useStatewireCommands(wholeCommands(file, ctl, {
    async begin(id: string, name: string, type: string, size: number) {
      mayWrite(this, "put a picture here");
      if (typeof type !== "string" || !KEPT.includes(type)) reject("This isn't a picture Images can keep.", "not-a-picture");
      return begin(store, id, name, type, size);
    },
    finish(id: string, full: Size, saw?: string, from?: string, sent?: Partial<Look>) {
      mayWrite(this, "put a picture here");
      const there = state.picture;
      if (there?.id === id) return there;
      if (state.versions.some((one) => one.id === id)) return onto(id).picture!;
      if (!asSeen(there?.id ?? "", saw)) reject("Someone has put another picture here since, so it stays.", "changed");
      const size = sizeOf(full);
      const source = there && from === there.id ? { id: there.id, look: { ...ctl.snapshot().look, ...(sent && lookOf(sent, there)) } } : undefined;
      const along = source && carried(source.look, there!, size);
      const [marks, threads] = [along ? state.marks.map(along.mark) : [], along ? state.threads.map(along.thread) : []];
      const original = store.finish(id, KEEP);
      edits.start(original.id, size);
      // The version before keeps its own, so these are new ones.
      for (const mark of marks) edits.put("marks", { ...mark, id: crypto.randomUUID() });
      for (const thread of threads) edits.put("threads", { ...thread, id: crypto.randomUUID() });
      prune();
      Object.assign(state, kept());
      if (source) state.picture!.source = source;
      events.emit("changed", { what: "picture" }, this.caller);
      return { ...original, ...size };
    },
    show(id: string) {
      mayWrite(this, "change the picture");
      if (picture().id === idOf(id)) return { done: true as const };
      store.show(id);
      Object.assign(state, kept());
      events.emit("changed", { what: "picture" }, this.caller);
      return { done: true as const };
    },
    async forget(saw?: string | string[]) {
      mayWrite(this, "delete versions");
      const shown = state.picture?.id ?? "";
      if (Array.isArray(saw) ? saw.includes(shown) : !asSeen(shown, saw)) reject("Someone has put another picture here since, so no version was deleted.", "changed");
      await store.forget(saw);
      prune();
      state.versions = kept().versions;
      return { done: true as const };
    },
    async cancel(id: string) {
      mayWrite(this, "put a picture here");
      await store.cancel(idOf(id));
      return { canceled: id };
    },
    look(change: Partial<Look>, of?: string) {
      mayWrite(this, "change the picture");
      const on = onto(of);
      const { w, h } = on.picture!;
      on.look = { ...on.look, ...lookOf(change, { w, h }) };
      edits.look(on.look);
      events.emit("changed", { what: "edit" }, this.caller);
      return { done: true as const };
    },
    paint(sent: Stroke[], of?: string) {
      mayWrite(this, "change the picture");
      const on = onto(of);
      const strokes = (Array.isArray(sent) ? sent : []).map(strokeOf);
      if (on.strokes.length + strokes.length > MOST.strokes) reject(`A picture has at most ${MOST.strokes} strokes. Undo some first.`, "full");
      for (const stroke of strokes) edits.put("strokes", stroke);
      follow(on, "strokes", strokes.map(({ id }) => id));
      events.emit("changed", { what: "touches" }, this.caller);
      return { done: true as const };
    },
    unpaint(ids: string[], of?: string) {
      mayWrite(this, "change the picture");
      const on = onto(of);
      edits.take("strokes", idsOf(ids));
      follow(on, "strokes", ids);
      events.emit("changed", { what: "touches" }, this.caller);
      return { done: true as const };
    },
    mark(sent: Mark[], of?: string) {
      mayWrite(this, "draw on the picture");
      const on = onto(of);
      const marks = (Array.isArray(sent) ? sent : []).map(markOf);
      if (on.marks.length + marks.length > MOST.marks) reject(`A picture has at most ${MOST.marks} marks. Remove some first.`, "full");
      for (const mark of marks) edits.put("marks", mark);
      follow(on, "marks", marks.map(({ id }) => id));
      events.emit("changed", { what: "marks" }, this.caller);
      return { done: true as const };
    },
    unmark(ids: string[], of?: string) {
      mayWrite(this, "draw on the picture");
      const on = onto(of);
      edits.take("marks", idsOf(ids));
      follow(on, "marks", ids);
      events.emit("changed", { what: "marks" }, this.caller);
      return { done: true as const };
    },
    comment(place: { x: number; y: number; w?: number; h?: number }, sent: string, text: string, agent?: boolean, of?: string) {
      mayWrite(this, "comment");
      const on = onto(of);
      const id = idOf(sent);
      if (on.threads.some((one) => one.id === id)) return { thread: id };
      if (on.threads.length >= MOST.threads) reject(`A picture has at most ${MOST.threads} comments. Delete some first.`, "full");
      const note: Note = { id, by: byOf(this, agent), at: Date.now(), text: wordsOf(text), reactions: [] };
      events.emit("commented", { thread: id, note: id, text: note.text, by: note.by }, this.caller);
      return setThread({ id, ...placeOf(place?.x, place?.y, place?.w, place?.h), resolved: false, notes: [note] }, on);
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
    /** A page opened before January 2, 2027 sends the comment's id and then its words, without what they were made from. */
    edit(thread: string, edit: CommentEdit | string, text?: string) {
      mayWrite(this, "comment");
      const to = threadOf(thread);
      const note = noteOf(to, typeof edit === "string" ? edit : edit?.id);
      if (note.by.user !== this.caller.auth) reject("Only who wrote a comment changes it.", "forbidden");
      let words: string;
      try {
        words = layComment(typeof edit === "string" ? { id: edit, text: text ?? "", from: note.text } : edit, note.text, MAX_TEXT);
      } catch (e) {
        return reject((e as Error).message, "invalid");
      }
      if (words !== note.text) events.emit("commented", { thread, note: note.id, text: words, by: note.by }, this.caller);
      return setThread({ ...to, notes: put(to.notes, { ...note, text: words, edited: true as const }) });
    },
    drop(thread: string, id: string, saw?: string[]) {
      mayWrite(this, "comment");
      const on = onto(edits.whose(thread));
      const to = on.threads.find((one) => one.id === thread);
      const note = to?.notes.find((one) => one.id === id);
      // Gone already: the same command again.
      if (!to || !note) return { thread };
      if (note.by.user !== this.caller.auth && !(this.caller.claims as AltoClaims).roles.includes("owner")) reject("Only who wrote a comment, and the file's owner, delete it.", "forbidden");
      if (to.notes[0]!.id !== id) return setThread({ ...to, notes: to.notes.filter((one) => one.id !== id) });
      if (leftOf(to.notes, saw).length) reject("Someone answered since, so it stays.", "changed");
      edits.take("threads", [thread]);
      follow(on, "threads", [thread]);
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
  }, () => void kept()));

  const asNow = () => (state.picture ? drawnAs(state.picture.id, state.look, state.strokes, state.marks) : "");
  const now = () => {
    const { w, h } = picture();
    return { look: state.look, full: { w, h } };
  };
  const mcp = useMcpServer({
    name: "images",
    instructions: MCP_INSTRUCTIONS,
    tools: imagesMcpTools({ state, edits, picture, asNow, now, commands }),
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
