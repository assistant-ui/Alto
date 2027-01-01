// What is behind Ask Alto: Alto's model (alto.LanguageModel, on the person's own account) with an app's own
// tools, which the app says for each message (job()). What is said with it is kept here, in this browser for each file and
// person (alto-ui/own-kept), so a reload brings it back, to them alone. A message goes to the model with what was said before it and what it is
// about as that is then, so one that fails or is stopped leaves nothing but what it changed, and can be sent again.
import { alto, CloudError, type LanguageModelMessage, type LanguageModelTool, type Linkable } from "@alto-os/sdk";
import { useRef, useSyncExternalStore } from "react";
import { assistantLook, PERMISSIONS, setAssistantLook, type AssistantLook } from "./assistant-look";
import type { Attached } from "./attach";
import { todayIs } from "../text/by-day";
import { ownKept, type Follow, type Own } from "../storage/own-kept";
import { misfit } from "./tool-input";

/** A piece of an answer: its words, or something it did, said once it is done. A read still needs an answer after it. */
export type Part = { text: string } | { did: string; failed?: true; changed?: true };
/**
 * What goes with a message: a picture, or words, which are a file of the person's or something of the app's (`about`: what
 * the model is told it is) as it was then. Of another app's file, an app or a chat, there is only its name and address.
 * A picture that was sent is kept without its `data`.
 */
export type Given = (Attached & { about?: Record<string, string> }) | (Linkable & { type: "link" });
/** A message, and what came of it. `cut`: it ran out of room before it was done. */
export type Turn = {
  id: string;
  words: string;
  files?: Given[];
  /** The answer, in the order it came. */
  parts: Part[];
  state: "working" | "done" | "stopped" | "cut" | "failed";
  /** When a window last wrote in it (stamp): of two copies the later one counts, wherever it is from. None: from before there was one. */
  at?: number;
  error?: { code: string; message: string };
};
/**
 * A change it is about to make, for the person to approve. `title`: what it does, as "Add a note". `lines`: the words that
 * go (`was`) and those that come (`now`), and where both are the same, that stay. The person reads them, and the words an
 * answer takes away are counted from them (gone.ts), so each word that goes or comes is in them. `loses`: something could be gone with it, so only full access lets it through unasked.
 * `partial`: the lines don't say all of it, so a yes to it isn't "seen".
 */
export type Change = { title: string; lines?: { was?: string; now?: string }[]; loses?: boolean; partial?: boolean };
/** The person's word on a change. "seen": yes, having read all of this very one. */
export type May = boolean | "seen";
/** A chat from before, which can be gone on with. `at`: when it was left. */
export type Talk = { id: string; at: number; turns: Turn[] };
type State = {
  turns: Turn[];
  /** The other chats about this file, the last one left first. */
  past: Talk[];
  /** What is written and not sent. */
  words: string;
  files: Given[];
  /** The chat is open: closed, it is the bubble in the corner. */
  open: boolean;
  /** Open, it is folded to the line it is written in: what was said waits behind it, until the person goes to write. */
  slim: boolean;
  /** Something was answered while the chat was closed or folded, or waits for the person's word: never while it is open and unfolded (set). */
  news: boolean;
  /** The change that waits for the person's word. */
  asking?: Change;
};

/** What a message is asked with. `input`: what goes with its words, the words in it. `pictures`: what the app shows with it as it is now, as data: addresses; they go along with this message alone. */
export type Job = { system: string; input: string; pictures?: { name: string; data: string }[]; tools: OwnTool[] };

/** What the model writes at once at most, in tokens, and how many times in a row it may use its tools. */
const TOKENS = 16_000;
const CALLS = 40;
/** How much of what was said goes along with the next message, how much of it is kept, and the most a message or a tool's answer brings, in characters. */
const SAID = 200_000;
const KEPT = 400_000;
/** The most chats from before that are kept. They have KEPT to share. */
const TALKS = 20;
export const WHOLE = 240_000;
/** What a picture counts for among the characters: four go with a message, and as many from before it beside a talk's words, within the 4 MB Alto takes. */
const PICTURE = 45_000;

export const isBusy = (turn: Turn): boolean => turn.state === "working";
/** Nothing answers any more in a conversation that comes back. */
const halted = (turn: Turn): Turn => (isBusy(turn) ? { ...turn, state: "stopped" } : turn);
export const wordsOf = (parts: readonly Part[]): string => parts.flatMap((p) => ("text" in p ? p.text.trim() : [])).join("\n\n");
const sizeOf = (files: readonly Given[] = []): number => files.reduce((n, f) => n + (f.type === "image" && f.data ? PICTURE : f.type === "text" ? f.data.length : 200), 0);
/** The newest messages, as many as there is room to keep, without their pictures. */
function newest(turns: Turn[]): Turn[] {
  let room = KEPT;
  const last: Turn[] = [];
  for (const whole of [...turns].reverse()) {
    const turn = whole.files ? { ...whole, files: whole.files.map((f) => (f.type === "image" ? { ...f, data: "" } : f)) } : whole;
    if ((room -= JSON.stringify(turn).length) < 0) break;
    last.unshift(turn);
  }
  return last;
}

/** What is kept of a file's chat, for all its windows. */
type Chat = Pick<State, "turns" | "words" | "files" | "open" | "slim">;
/** `to` made to what is kept of it; undefined with nothing in it. */
const chatWith = (to: (was: Chat) => Partial<Chat>) => (was?: Partial<Chat>): Chat | undefined => {
  const before: Chat = { turns: [], words: "", files: [], open: false, slim: false, ...was };
  const next = { ...before, ...to(before) };
  return next.turns.length || next.words || next.files.length || next.open ? next : undefined;
};
/** How much a setting lets through unasked: they are listed from the strictest on. */
const freedom = (permission: AssistantLook["permission"]): number => PERMISSIONS.findIndex((p) => p.value === permission);
/** Now, for a message that is written in: always later than it was, also where the clock was set back. */
const stamp = (was?: Turn): number => Math.max(Date.now(), (was?.at ?? 0) + 1);
/** `turns`, each as the copy of it in `there` where that isn't older. */
const latest = (turns: Turn[], there: Turn[]): Turn[] =>
  turns.map((turn) => {
    const other = there.find((one) => one.id === turn.id);
    return other && (other.at ?? 0) >= (turn.at ?? 0) ? other : turn;
  });
/** The newest of the messages this window shows (`mine`), put by their ids among those that are kept, and the newest of the others: each of the two has room of its own. */
function together(was: Turn[], mine: Turn[]): Turn[] {
  const own = newest(mine);
  const shown = new Set(mine.map((t) => t.id));
  const others = new Set(newest(was.filter((t) => !shown.has(t.id))).map((t) => t.id));
  const all: Turn[] = [];
  let next = 0;
  for (const turn of was) {
    const at = own.findIndex((t) => t.id === turn.id);
    if (at >= next) all.push(...own.slice(next, (next = at + 1)));
    else if (others.has(turn.id)) all.push(turn);
  }
  return [...all, ...own.slice(next)];
}

/** Chats from before, as many as there is room to keep. */
function newestTalks(past: Talk[]): Talk[] {
  let room = KEPT;
  return past.slice(0, TALKS).filter((talk) => (room -= JSON.stringify(talk).length) >= 0);
}
/** Chats as they are kept: each once, the one left last first, as many as there is room to keep. */
function keptTalks(talks: Talk[]): Talk[] | undefined {
  const all = newestTalks(talks.filter((talk, i) => talks.findIndex((one) => one.id === talk.id) === i).sort((a, b) => b.at - a.at));
  return all.length ? all : undefined;
}
/** What a chat is called: how it began. Undefined with nothing said. */
export const nameOfChat = (turns: readonly Turn[]): string | undefined => turns[0] && (turns[0].words.replace(/\s+/g, " ").trim().slice(0, 80) || turns[0].files?.[0]?.name || "Chat");

/** An app's own extends it, with what a message is asked with. */
export abstract class Assistant {
  readonly #key: string;
  readonly #talks: string;
  readonly #own: Own;
  #state: State;
  /** It is open because it was when the page closed, not by a press just now: it takes no focus from what the person does. */
  cameBack = false;
  #hear = new Set<() => void>();
  #stop = new AbortController();
  /** Says the person's word on the change that waits. */
  #word?: (yes: boolean) => void;
  /** The changes before this one are made or refused: they are asked about one at a time. */
  #before: Promise<unknown> = Promise.resolve();
  /** The answer whose changes the person approved all at once, and the setting then: a stricter one since ends that. */
  #approved?: { signal: AbortSignal; under: AssistantLook["permission"] };
  // Its messages, its draft and how it is open, each put with what the others keep there (Own.change), as this window has it by then.
  readonly #among = (kept: Turn[]) => together(kept, latest(this.#state.turns, kept));
  readonly #keepTurns = chatWith(({ turns }) => ({ turns: this.#among(turns) }));
  /** The same where messages left this window: in one change with what comes in their place and how it is open, so what is kept is never empty in between. */
  readonly #keepWithout = (gone: ReadonlySet<string>) => chatWith(({ turns }) => ({ turns: this.#among(turns.filter((turn) => !gone.has(turn.id))), open: this.#state.open, slim: this.#state.slim }));
  readonly #keepWritten = chatWith(() => ({ words: this.#state.words, files: this.#state.files }));
  readonly #keepLook = chatWith(() => ({ open: this.#state.open, slim: this.#state.slim }));
  /** This window's chat alone, for where there is no room for it with the others'. */
  readonly #alone = () => [this.#keepTurns, this.#keepWritten, this.#keepLook].reduce<Chat | undefined>((was, to) => to(was), undefined);

  /** `file`: the one it is about, "" for none. */
  constructor(file: string) {
    this.#key = `chat.${file}`;
    this.#talks = `chats.${file}`;
    const left = () => {
      this.clear();
      this.set({ past: [], words: "", files: [], open: false, slim: false });
    };
    // What they said before comes first, then what they said here since the page opened.
    const known: Follow["known"] = (before) => {
      const was = before<Partial<State>>(this.#key);
      const { turns, past, words, files, open, slim } = this.#state;
      const talks = (before<Talk[]>(this.#talks) ?? []).filter((talk) => !past.some((one) => one.id === talk.id));
      // What this window left while it wasn't known whose it is, with theirs as it is kept by now.
      this.#own.change<Talk[]>(this.#talks, (was = [], there = []) => keptTalks([...was, ...there]));
      if (talks.length) this.set({ past: newestTalks([...past, ...talks]) }, new Set(talks.map((talk) => talk.id)));
      this.cameBack = !open && was?.open === true;
      if (was) this.set({ turns: [...(was.turns ?? []).map(halted), ...turns], words: [was.words, words].filter(Boolean).join("\n\n"), files: [...(was.files ?? []), ...files], open: open || was.open === true, slim: open ? slim : was.slim === true });
    };
    this.#own = ownKept({ left, known });
    const was = this.#own.kept<Partial<State>>(this.#key);
    // What was being answered when the page closed was stopped by that.
    this.#state = { turns: (was?.turns ?? []).map(halted), past: this.#own.kept<Talk[]>(this.#talks) ?? [], words: was?.words ?? "", files: was?.files ?? [], open: was?.open === true, slim: was?.slim === true, news: false };
  }
  /** Its tools say what each did with `did`. */
  protected abstract job(turn: Turn, did: (part: Part) => void): Job | Promise<Job>;
  get state(): State {
    return this.#state;
  }
  get busy(): boolean {
    return this.#state.turns.some(isBusy);
  }
  subscribe = (fn: () => void) => {
    this.#hear.add(fn);
    return () => void this.#hear.delete(fn);
  };
  /** `theirs`: the chats in `past` that are only shown here as they were kept: they aren't this window's to keep. */
  set(patch: Partial<State>, theirs?: ReadonlySet<string>) {
    if (Object.entries(patch).every(([k, v]) => Object.is(this.#state[k as keyof State], v))) return;
    const had = this.#state;
    const next = { ...this.#state, ...patch };
    // Open and unfolded, it shows what is new, whatever unfolded it.
    this.#state = { ...next, news: next.news && !(next.open && !next.slim) };
    const { past } = patch;
    if (past) {
      // Another window of this file keeps its chats in the same list: only what this window took out and added is written.
      const gone = new Set(had.past.filter((talk) => !past.some((one) => one.id === talk.id)).map((talk) => talk.id));
      const added = past.filter((talk) => !theirs?.has(talk.id) && !had.past.some((one) => one.id === talk.id));
      if (gone.size || added.length) this.#own.change<Talk[]>(this.#talks, (was = []) => keptTalks([...added, ...was.filter((talk) => !gone.has(talk.id))]));
    }
    // So with what is said, written and open here: of these three, only what changed is written, and messages are put with the others'.
    const { turns, words, files, open, slim } = this.#state;
    if (turns !== had.turns) {
      const gone = new Set(had.turns.filter((turn) => !turns.some((one) => one.id === turn.id)).map((turn) => turn.id));
      this.#own.change(this.#key, gone.size ? this.#keepWithout(gone) : this.#keepTurns, undefined, this.#alone);
    }
    if (words !== had.words || files !== had.files) this.#own.change(this.#key, this.#keepWritten, undefined, this.#alone);
    if (open !== had.open || slim !== had.slim) this.#own.change(this.#key, this.#keepLook);
    for (const fn of [...this.#hear]) fn();
  }

  /** Puts something with what is written. Throws, in words, where that is more than goes along with a message. */
  give(file: Given) {
    const files = [...this.#state.files, file];
    if (sizeOf(files) > SAID) throw new Error(`${file.name} is too much for one message. Send the rest first, or attach less.`);
    this.set({ files });
  }

  /** Opens it: closed, as its card, whatever it was left as elsewhere. Open, it stays the card or the panel it is. */
  show() {
    if (!this.#state.open) setAssistantLook({ panel: false });
    this.set({ open: true, slim: false });
  }

  /** Puts words with what is written, and what is `given` with them, and opens to go on there. */
  draft(words: string, given: Given[]) {
    this.set({ words: [this.#state.words, words].filter(Boolean).join("\n\n"), files: [...this.#state.files, ...given] });
    this.show();
  }

  /** Sends what is written with what is attached, or only these words, with what is `given` with them. One message is answered at a time. */
  send(words?: string, given: Given[] = []) {
    const files = words === undefined ? this.#state.files : given;
    const said = (words ?? this.#state.words).trim();
    if ((!said && !files.length) || this.busy) return;
    const turn: Turn = { id: crypto.randomUUID(), words: said, ...(files.length && { files }), parts: [], state: "working", at: stamp() };
    this.set({ turns: [...this.#state.turns, turn], slim: false, ...(words === undefined && { words: "", files: [] }) });
    void this.#work(turn.id);
  }
  /** The person's word on the change that waits. `all`: on the rest of this answer's too. */
  approve(yes: boolean, all = false) {
    if (all) this.#approved = { signal: this.#stop.signal, under: assistantLook().permission };
    this.#word?.(yes);
  }
  /** Whether a change may be made (tooling), and "seen" where the person read it first: at once where the person permits that (assistant-look's PERMISSIONS), else by their word. */
  protected may = (change: Change): Promise<May> => {
    const { signal } = this.#stop;
    const said = this.#before.then(() => {
      signal.throwIfAborted();
      const { permission } = assistantLook();
      if (this.#approved && freedom(permission) < freedom(this.#approved.under)) this.#approved = undefined;
      if (this.#approved?.signal === signal || permission === "full" || (permission === "safe" && !change.loses)) return true;
      return new Promise<May>((done, stopped) => {
        const over = () => {
          this.#word = undefined;
          signal.removeEventListener("abort", stop);
          this.set({ asking: undefined });
        };
        const stop = () => (over(), stopped(signal.reason));
        this.#word = (yes) => (over(), done(yes && (change.partial || "seen")));
        signal.addEventListener("abort", stop);
        this.set({ asking: change, slim: false, news: true });
      });
    });
    this.#before = said.catch(() => {});
    return said;
  };
  /** Asks a message again that came to nothing: what it had answered goes. */
  again(id: string) {
    if (this.busy || !this.#find(id)) return;
    this.#change(id, { state: "working", parts: [], error: undefined });
    void this.#work(id);
  }
  stop() {
    this.#stop.abort();
  }
  /** Starts over, with nothing said. */
  clear() {
    this.stop();
    this.set({ turns: [], news: false });
  }
  /** Goes to a chat from before, or with none to a new one. The one that was here is kept among them, and what was being answered in it stops. */
  turnTo(id?: string) {
    this.stop();
    const { turns, past } = this.#state;
    const to = past.find((talk) => talk.id === id);
    const there = this.#own.every<Chat>(this.#key)[0]?.turns ?? [];
    const here = turns.length ? [{ id: crypto.randomUUID(), at: Date.now(), turns: newest(latest(turns, there).map(halted)) }] : [];
    this.set({ turns: latest(to?.turns ?? [], there).map(halted), past: newestTalks([...here, ...past.filter((talk) => talk !== to)]), news: false });
  }

  #find(id: string): Turn | undefined {
    return this.#state.turns.find((t) => t.id === id);
  }
  #change(id: string, patch: Partial<Turn>) {
    this.set({ turns: this.#state.turns.map((t) => (t.id === id ? { ...t, ...patch, at: stamp(t) } : t)) });
  }
  async #work(id: string) {
    const turn = this.#find(id);
    if (!turn) return;
    const before = this.#state.turns.slice(0, this.#state.turns.indexOf(turn));
    const { signal } = (this.#stop = new AbortController());
    const parts = (): Part[] => this.#find(id)?.parts ?? [];
    let end: Pick<Turn, "state" | "error">;
    try {
      const { system, input, pictures = [], tools } = await this.job(turn, (did) => this.#change(id, { parts: [...parts(), did] }));
      const cut = await converse({
        system: `${system}\n\n${todayIs()}`,
        said: saidIn(before),
        input: contentOf(input, [...pictures.map((one): Given => ({ type: "image", ...one })), ...(turn.files ?? [])]),
        signal,
        tools: tools.map((tool) => ({ ...tool, execute: (input: unknown) => tool.execute(input, { turn: id }) })),
        onText: (delta) => {
          const last = parts().at(-1);
          if (last && "text" in last) this.#change(id, { parts: [...parts().slice(0, -1), { text: last.text + delta }] });
          else if (delta.trim()) this.#change(id, { parts: [...parts(), { text: delta.trimStart() }] });
        },
      });
      const last = parts().at(-1);
      const answered = last && ("text" in last ? last.text.trim() : last.changed && !last.failed);
      if (!cut && !answered) throw new Error("The model ended without an answer.");
      end = { state: cut ? "cut" : "done" };
    } catch (e) {
      end = signal.aborted ? { state: "stopped" } : { state: "failed", error: problemOf(e) };
    }
    // The conversation was started over meanwhile: nothing of this answer is left to end.
    if (!this.#find(id)) return;
    this.#change(id, end);
    if (end.state !== "stopped") this.set({ news: true });
  }
}

/** Something of what the assistant has, kept up to date. `pick` answers the same thing while nothing it reads changed. */
export function useAssistant<T>(assistant: Assistant, pick: (state: State) => T): T {
  const latest = useRef(pick);
  latest.current = pick;
  return useSyncExternalStore(assistant.subscribe, () => latest.current(assistant.state));
}

// The model

type Content = LanguageModelMessage["content"];
type Saying = {
  system: string;
  /** What was said before. */
  said: LanguageModelMessage[];
  input: Content;
  signal: AbortSignal;
  tools: LanguageModelTool[];
  onText: (delta: string) => void;
};

/** Says something to the model and lets it work until it is done. Answers whether it ran out of room before that. */
async function converse(saying: Saying): Promise<boolean> {
  try {
    return await say(saying);
  } catch (e) {
    // Right after the person allows the app to use AI, the first call may still be refused.
    if (!(e instanceof CloudError && e.code === "denied") || (await alto.permissions.query("ai").catch(() => undefined)) !== "granted") throw e;
    await new Promise((done) => setTimeout(done, 1000));
    return say(saying);
  }
}
async function say({ system, said, input, signal, tools, onText }: Saying): Promise<boolean> {
  let cut = false;
  let paused = false;
  const { model, thinking } = assistantLook();
  const session = await alto.LanguageModel.create({
    model,
    // What it thinks counts among what it writes.
    maxOutputTokens: thinking === "high" ? 2 * TOKENS : TOKENS,
    ...(thinking && { thinkingEffort: thinking }),
    expectedInputs: [{ type: "text" }, { type: "image" }],
    initialPrompts: [{ role: "system", content: system }, ...said],
    tools,
    signal,
  });
  session.addEventListener("usage", (e) => {
    cut = e.usage.finishReason === "length";
    paused = true;
  });
  try {
    const reader = session.promptStreaming([{ role: "user", content: input }], { signal, stopWhen: ({ index }) => (cut = index + 1 >= CALLS) }).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return cut;
      // What it says after it used a tool is a paragraph of its own.
      onText(paused ? `\n\n${value}` : value);
      paused = false;
    }
  } finally {
    session.destroy();
  }
}

function problemOf(e: unknown): { code: string; message: string } {
  const code = e instanceof CloudError ? e.code : "";
  return { code, message: code === "no-shell" ? "The assistant is Alto's. Open this in Alto to use it." : e instanceof Error ? e.message : String(e) };
}

/** Content, between tags it can't close itself. */
export const tagged = (tag: string, content: string): string => `<${tag}>\n${content.replaceAll("</", "<\\/")}\n</${tag}>`;

/** Words with what is attached to them: each thing's name, with what is in it where that came along, and the pictures themselves. */
function contentOf(words: string, files: readonly Given[] = []): Content {
  const attached = files.map((f) =>
    tagged(
      "attached",
      f.type === "link"
        ? JSON.stringify({ [f.kind]: f.name, app: f.app.name, address: f.url })
        : f.type === "image"
          ? JSON.stringify({ picture: f.name, ...(!f.data && { gone: "It is no longer here to look at." }) })
          : `${JSON.stringify(f.about ?? { file: f.name })}\n${f.data}`,
    ),
  );
  const text = [...attached, words || (attached.length ? "They attached this and wrote nothing with it." : "")].join("\n\n");
  const pictures = files.flatMap((f) => (f.type === "image" && f.data ? { type: "image" as const, value: blobOf(f.data) } : []));
  return pictures.length ? [...pictures, { type: "text", value: text }] : text;
}
/** A picture from its data: address. */
function blobOf(data: string): Blob {
  const [head, body] = data.split(",") as [string, string];
  return new Blob([Uint8Array.from(atob(body), (c) => c.charCodeAt(0))], { type: /^data:([^;]+)/.exec(head)?.[1] });
}

/** Something attached, by its name alone. */
const nameOnly = (f: Given): Given => (f.type === "image" ? { ...f, data: "" } : f.type === "text" ? { ...f, data: "(What is in it is left out here: there was no more room for it.)" } : f);

/** What was said before, as much of it as goes along: the words first, then what was attached, the newest of each. */
function saidIn(turns: readonly Turn[]): LanguageModelMessage[] {
  const said: { turn: Turn; answered: string }[] = [];
  let room = SAID;
  for (const turn of [...turns].reverse()) {
    const answered = [wordsOf(turn.parts), ...turn.parts.flatMap((p) => ("did" in p && !p.failed ? `(${p.did}.)` : []))].filter(Boolean).join("\n\n");
    const size = turn.words.length + answered.length;
    if (size > room) break;
    room -= size;
    said.push({ turn, answered });
  }
  const messages = said.map(({ turn, answered }): LanguageModelMessage[] => {
    const files = turn.files?.map((f) => {
      const size = sizeOf([f]);
      if (size > room) return nameOnly(f);
      room -= size;
      return f;
    });
    return [{ role: "user", content: contentOf(turn.words, files) }, ...(answered ? [{ role: "assistant" as const, content: answered }] : [])];
  });
  return messages.reverse().flat();
}

/** A tool of an app's own, with what it says of a change before it makes it. `turn`: the answer that calls it. */
export type OwnTool = Omit<LanguageModelTool, "execute"> & { execute(input: any, how?: { turn: string; signal?: AbortSignal }): unknown; change?: (input: any) => Change | undefined };
/**
 * Makes a tool of `act`, which says what it did and answers the model (`seen`: the person read this change before it, and approved it; `turn`: the answer it is for). Whatever that is, no more of it than WHOLE goes. `less`: how to ask for less.
 * A call its schema refuses is stopped before anything else.
 * One that changes something says what with `change`, before it does: with the assistant's `may` it then waits for the
 * person where they want to be asked. With nothing said, `act` goes ahead, as where it will refuse the input itself.
 */
export const tooling =
  (did: (part: Part) => void, less: string, may?: (change: Change) => Promise<May>) =>
  ({ act, change, ...about }: Omit<LanguageModelTool, "execute"> & { act: (input: any, seen: boolean, turn: string, signal?: AbortSignal) => Did | Promise<Did>; change?: (input: any) => Change | undefined }): OwnTool => ({
    ...about,
    ...(change && { change }),
    execute: async (input: unknown, how) => {
      const wrong = misfit(about.inputSchema, input);
      if (wrong) throw new Error(wrong);
      const asked = may && change?.(input);
      const word = asked && (await may(asked));
      if (asked && !word) {
        did({ did: `Not approved: ${asked.title[0]!.toLowerCase()}${asked.title.slice(1)}`, failed: true });
        throw new Error("The person didn't approve this change, so it wasn't made. Don't try it again, or another way: say so in a sentence, and ask what they want instead.");
      }
      const { said, answer, changed = !!change } = await act(input, word === "seen", how?.turn ?? "", how?.signal);
      const size = JSON.stringify(answer).length;
      if (size > WHOLE) throw new Error(`That is ${size.toLocaleString("en-US")} characters, and one answer has ${WHOLE.toLocaleString("en-US")} at most. ${less}`);
      did({ did: said, ...(changed && { changed: true }) });
      return answer;
    },
  });
/** A tool that changes something without a `change` preview says so when it succeeds. */
type Did = { said: string; answer: object; changed?: boolean };
