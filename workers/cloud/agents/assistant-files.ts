// What the person's assistant may do in their files (workers/dashboard/src/agents/assistant/offers.ts): the yes they gave, for one
// file or always in an app, and which files each of its conversations has read. The shell asks before every call of a
// tool; no app reaches this (shell-entry.ts).
//
// A yes for an app covers the files there that are the person's own and that nobody else can open, and only Alto's apps have it.
// A file that others can open is asked about by itself, once: they see what is changed there at once. One for a file remembers
// the person's role in it, and whether others could open it: with more than that, it is asked again.
//
// What somebody else wrote in one file could have the assistant carry things to another. So once a conversation has
// read a file, its first call in another one is asked about too, unless both are the person's own, in apps of Alto's, and
// nobody else can open either; and so is the first app it makes, which can send what it holds anywhere, and the first code it writes in a file. A file in another
// maker's app counts as one that others can open: what its tools answer is that maker's words.
//
// In doubt it asks: a conversation whose record is gone, and files it read too long ago to be kept by name, count as read
// and open to others.
import type { CloudExports } from "../platform/rpc";
import { fail, json } from "../answers";
import { appRunner, appStore, storageDid } from "../identity/did/did-alias";
import { cleanText } from "../../../packages/protocol/src/shown-name";
import { parseLiveWorkerId, type Role } from "../../../packages/protocol/src/live-workers";
import { parseDid } from "../../../packages/app-bundle/src/swbn/identity";
import { isAltoApp } from "../../../packages/app-bundle/src/app-roles";

/** A file on the person's device alone, by the id it has there. */
const ON_DEVICE = /^device:[\w-]{1,64}$/;
const CHAT = /^[\w-]{1,100}$/;
/** What a conversation makes, in the place of a file. */
const DRAFTS = "drafts";
const FILES_MAX = 2_000;
/** More than Chat keeps conversations (apps/chat/shared/chat.ts MAX_CHATS). */
const CHATS_MAX = 1_200;
/**
 * In the place of a record that is gone: its conversation has read files, and which isn't known any more. True where it made room for
 * newer ones, and the time where its conversation was deleted (forget).
 */
const DROPPED = "assistant-dropped:";
/** For so long after a conversation was deleted nothing is written of it, as an answer in it may still be running: one turn takes ten minutes at most (offers.ts). */
const ENDING_MS = 60 * 60_000;
const READS_MAX = 100;
/** In the place of files a conversation read and that aren't kept by name any more: others may be able to open them. */
const MORE = "more";
const OTHER_FILES = { name: "other files", alone: false };

export interface AssistantGrants {
  /** By the file's id. */
  files: Record<string, { app: string; name: string; appName: string; role: Role; /** Others could open it then. */ shared?: true; at: number }>;
  /** By the app's DID. */
  apps: Record<string, { name: string; at: number }>;
}
/** What a conversation read, by the file's id, and for each place it went on to, the yeses the person gave for what it had read (`shown`). `alone`: it was theirs, and nobody else's, then. */
export interface Chat {
  reads: Record<string, { name: string; alone: boolean }>;
  went: Record<string, string[]>;
  /** How often files it can't name any more were added to what it read: each time is news to whoever was allowed to go on before. */
  unnamed?: number;
  /**
   * The conversations whose words it has, as copies or linked in it, by their names, each as it was when this one was told last: which
   * write of its record that was (`at` and `rev`) and how often it had added unnamed files. A bare number is the
   * count alone, as it was kept at first.
   */
  told?: Record<string, { at: number; rev: number; unnamed: number } | number>;
  /** How often it was written: with `at`, which write a reader has seen, also where two fall in one moment. */
  rev?: number;
  at: number;
}
/** What the shell is to ask. `always`: with "Always in <app>". `yes`: they never said it may work here. `from`: the names of the files this conversation has read that they are to know of. `unnamed`: the last of them is no name, and stands for files nobody can name any more. `shared`: others can open the file it would begin to work in. */
export type AssistantAsk = { yes: boolean; always: boolean; from: string[]; unnamed?: true; /** What the question said, to send back with its answer (see decide). */ named: string[]; viewer: boolean; shared: boolean; /** The way back can be allowed in the same press: every file in `from` has a name. */ both?: boolean };
export type AssistantMay = { ok: true } | { ask: AssistantAsk };

/** As much of a Durable Object's storage as this uses. */
interface Kv {
  get<T>(key: string): T | undefined;
  put(key: string, value: unknown): void;
  delete(key: string): unknown;
  list<T>(how: { prefix: string }): Iterable<[string, T]>;
}
/** What the person's Workspace keeps of it. */
export class AssistantFiles {
  readonly #kv: Kv;
  constructor(kv: Kv) {
    this.#kv = kv;
  }
  grants(): AssistantGrants {
    return this.#kv.get<AssistantGrants>("assistant-files") ?? { files: {}, apps: {} };
  }
  put(g: AssistantGrants) {
    const files = Object.entries(g.files);
    if (files.length > FILES_MAX) g.files = Object.fromEntries(files.sort((a, b) => b[1].at - a[1].at).slice(0, FILES_MAX));
    this.#kv.put("assistant-files", g);
  }
  /**
   * A conversation's record. `worked`: the assistant says it has worked in files. Then one without a record has lost it, as has one whose
   * record was dropped (putChat), and what it read isn't known: it counts as files nobody can name. There is no other way to read a record, so no reader forgets this.
   */
  talk(id: string, worked: boolean): Chat {
    const kept = () => this.#kv.get<Chat>(`assistant-chat:${id}`);
    const talk = kept() ?? { reads: {}, went: {}, at: 0 };
    if (talk.at || !(worked || this.#kv.get(DROPPED + id))) return talk;
    more(talk);
    // A count that begins again begins where no earlier one of this conversation can have been (merge). Written at once: a question names it, and so does the answer.
    talk.unnamed = Date.now();
    this.putChat(id, talk);
    // Of one deleted just now nothing is written: each look is a new count, so no yes covers it, and an answer still running there gets no further.
    return kept() ?? talk;
  }
  /** Its record goes with its conversation (forget), and else only to make room for newer ones. */
  putChat(id: string, chat: Chat) {
    const dropped = this.#kv.get<true | number>(DROPPED + id);
    if (typeof dropped === "number" && Date.now() - dropped < ENDING_MS) return;
    const fresh = chat.at === 0;
    this.#kv.put(`assistant-chat:${id}`, { ...chat, rev: (chat.rev ?? 0) + 1, at: Date.now() });
    if (!fresh) return;
    const all = [...this.#kv.list<Chat>({ prefix: "assistant-chat:" })];
    for (const [key] of all.sort((a, b) => a[1].at - b[1].at).slice(0, Math.max(0, all.length - CHATS_MAX))) {
      this.#kv.put(DROPPED + key.slice("assistant-chat:".length), true);
      this.#kv.delete(key);
    }
  }
  /** This conversation is deleted, or with `until` all of them that were last written by then: the names of the files they read go with them. */
  forget(which: { chat: string } | { until: number }) {
    const gone = "chat" in which ? [which.chat] : [...this.#kv.list<Chat>({ prefix: "assistant-chat:" })].flatMap(([key, { at }]) => (at <= which.until ? [key.slice("assistant-chat:".length)] : []));
    for (const id of gone) {
      this.#kv.delete(`assistant-chat:${id}`);
      // With the whole file it may be one of another file of Chat's, which goes on.
      this.#kv.put(DROPPED + id, "chat" in which ? Date.now() : true);
    }
  }
}

/** Files nobody can name any more stand in `talk` for one more than before, and by another name (`shown`): where the person let it go on with the others, they are asked again. */
function more(talk: Chat) {
  talk.reads[MORE] = OTHER_FILES;
  talk.unnamed = (talk.unnamed ?? 0) + 1;
}
/**
 * `talk` has read file `id`. The one place that says whether a file it read is the person's alone: it is only while every read of it
 * found it so. Once others could open it, what it holds may be theirs, whatever becomes of the file. `name`: as it is called now. Returns whether that changed anything.
 */
function read(talk: Chat, id: string, name: string, alone: boolean): boolean {
  const was = talk.reads[id];
  const now = { name, alone: alone && (was?.alone ?? true) };
  if (was && was.name === now.name && was.alone === now.alone) return false;
  talk.reads[id] = now;
  return true;
}
/** What a yes adds where others can open the file, and where its question said that what is written can be code. */
const OTHERS = " others";
const CODE = " code";
/**
 * A file `talk` read, as a question names it to whoever answers, and as a yes for it is kept: its id with whether others could open it, and
 * for the files nobody can name, how many times such were added by then. So a yes, kept or still on its way, says what it was given for, and
 * counts for that alone: once others can open the file, or more were added, it is by another name, and is asked about again.
 * The one place that makes these: neither an answer nor a kept yes is ever compared with a plain id.
 */
const shown = (talk: Chat, id: string, alone = talk.reads[id]!.alone): string => (id === MORE ? `${MORE}:${talk.unnamed ?? 0}` : alone ? id : id + OTHERS);
/** The files `ids` in a question (AssistantAsk), in one order: what it calls them, and what it said of each (`by`). A name that is one of the words a shell from before `unnamed` takes for Alto's own gets a space, by which that one takes it for a name. */
const asks = (talk: Chat, ids: readonly string[], by: (id: string) => string): Pick<AssistantAsk, "from" | "unnamed" | "named"> => {
  const known = ids.filter((id) => id !== MORE);
  const names = known.map((id) => talk.reads[id]!.name).map((name) => (name === OTHER_FILES.name || name === "a file" ? `${name} ` : name));
  return known.length < ids.length ? { from: [...names, OTHER_FILES.name], unnamed: true, named: [...known, MORE].map(by) } : { from: names, named: known.map(by) };
};
/** The same as `shown` on its way into another file, with whether others can open that one, too. */
const into = (source: string, alone: boolean): string => (alone ? source : `${source} into${OTHERS}`);
/** The yeses in `kept` that still name something `talk` has read, however they were given. */
const still = (talk: Chat, kept: readonly string[] = []): string[] => {
  const now = new Set(Object.keys(talk.reads).map((id) => shown(talk, id)));
  return kept.filter((yes) => now.has(yes.replace(CODE, "").replace(` into${OTHERS}`, "")));
};
/** Keeps at most READS_MAX of what it read by name: the first ones count as files that others can open. */
function fold(talk: Chat) {
  for (let ids = Object.keys(talk.reads); ids.length > READS_MAX; ids = Object.keys(talk.reads)) {
    delete talk.reads[ids.find((id) => id !== MORE)!];
    more(talk);
  }
}
/** How many conversations one remembers being told of: of an older one it is told as if for the first time. */
const TOLD_MAX = 200;
/**
 * `talk` has read what conversation `of` had, whose record is `from`: as its copy, or as that one was linked in it. A file counts
 * as the person's alone only if both say so (read); and what `from` can't name any more is news to `talk`, whatever it was allowed
 * with its own before. Told the same again, nothing changes: `talk` keeps how far it was told of each.
 */
export function merge(talk: Chat, of: string, from: Chat): boolean {
  const told = (talk.told ??= {});
  const unnamed = from.unnamed ?? 0;
  const was = told[of];
  const rev = from.rev ?? 0;
  // Told the same again: nothing changes, also where names of its files were folded away here since.
  if (typeof was === "object" && was.at === from.at && was.rev === rev && was.unnamed === unnamed) return false;
  for (const [id, { name, alone }] of Object.entries(from.reads)) if (id !== MORE) read(talk, id, talk.reads[id]?.name ?? name, alone);
  if (from.reads[MORE] && (typeof was === "object" ? was.unnamed : was) !== unnamed) more(talk);
  delete told[of];
  told[of] = { at: from.at, rev, unnamed };
  for (const old of Object.keys(told).slice(0, -TOLD_MAX)) delete told[old];
  fold(talk);
  return true;
}
/** Conversation `to` has what was said in `from`. `worked`, `toWorked`: the assistant's word that each has worked in files. */
export function copied(kept: Pick<AssistantFiles, "talk" | "putChat">, from: string, to: string, worked: boolean, toWorked: boolean): void {
  const was = kept.talk(from, worked);
  if (!Object.keys(was.reads).length) return;
  const now = kept.talk(to, toWorked);
  // Written only where something changed: whoever was told of `to` hears of a write as news.
  if (merge(now, from, was)) kept.putChat(to, now);
}

/** The file as it is now, to its person. `alone`: it is theirs, in an app of Alto's, and nobody else can open it. */
interface Look {
  /** The DID its app's data is kept under. */
  app: string;
  role: Role;
  alone: boolean;
  /** Somebody else can open it, or may be able to. */
  shared: boolean;
}
async function look(exports: CloudExports, user: string, app: string, file: string): Promise<Look | undefined> {
  if (ON_DEVICE.test(file)) return { app, role: "owner", alone: isAltoApp(app), shared: false };
  const ref = parseLiveWorkerId(file);
  if (!ref) return undefined;
  // On another host than this one: who is in it isn't known here.
  if (ref.host !== "cloud") return { app, role: "editor", alone: false, shared: true };
  const kept = await storageDid(exports, app);
  if (!(await appStore(exports, kept).roleOf(ref.name, ref.key, user))) return undefined;
  const now: { role: Role; alone: boolean } | null = await appRunner(exports, kept, { className: ref.name, name: ref.key }).platformAssistantLook(user);
  return now ? { app: kept, role: now.role, alone: now.alone && isAltoApp(kept), shared: !now.alone } : undefined;
}

const RANK: Record<Role, number> = { viewer: 0, editor: 1, owner: 2 };

/** One call the assistant is about to make, in conversation `chat`, and `how` the person said yes to it, once they have: to this file, always in its app, or only to going on there with what was read. */
type How = "file" | "always" | "on";
type Asked = { chat: string; app: string; file: string; name: string; appName: string; /** What it writes there is code, which can send what is in it anywhere, as an app can. */ code?: true } & Worked & (
  | { how?: undefined }
  /** `named`: what the question the person answered said (AssistantAsk). `both`: and back, from this file to each of them, in this conversation. */
  | { how: How; named: readonly string[]; both?: boolean; /** The question said that what is written there can be code. */ coded?: true }
);
/** `worked`: the assistant says this conversation has worked in files before. Without a record of it here, what it read isn't known. */
type Worked = { worked?: boolean };
/**
 * Whether the call may go, by what stands now. With a yes that covers it, and with one just given, the file counts as read.
 * An answer is for what its question said, which `named` brings back: first of this file itself, the person's role in it and who else could
 * open it, then each file read before, as `shown` named it. Without the first as it is now it allows nothing, and it is for no file read since.
 */
export function decide(kept: Pick<AssistantFiles, "grants" | "put" | "talk" | "putChat">, now: Look, { chat, file, name, appName, worked, code, ...said }: Asked): AssistantMay {
  // What the question said of this file itself: an answer to one that said something else, as it was then, is none.
  const itself = `to ${now.role}${now.alone ? "" : OTHERS}${now.shared ? " shared" : ""}`;
  const how = said.how && said.named.includes(itself) ? said.how : undefined;
  const grants = kept.grants();
  const talk = kept.talk(chat, worked === true);
  const own = now.role === "owner";
  // "Always" is for what is theirs alone: `alone` says so only of an owner's file in an app of Alto's.
  const mayAlways = own && now.alone && isAltoApp(now.app);
  const covered = () => {
    const given = grants.files[file];
    return !!((given && given.app === now.app && RANK[given.role] >= RANK[now.role] && (given.shared || !now.shared)) || (mayAlways && grants.apps[now.app]));
  };
  // Into code nothing goes unasked, also from one file of the person's own to another.
  const alone = now.alone && (talk.reads[file]?.alone ?? true);
  const yesFor = (id: string) => into(shown(talk, id), alone);
  const allowed = (id: string) => talk.went[file]?.includes(yesFor(id) + CODE) || (!code && talk.went[file]?.includes(yesFor(id)));
  const before = Object.entries(talk.reads).filter(([id, r]) => id !== file && (code || !(r.alone && now.alone)));
  /** What the person is asked as things stand: `news`, the files read that weren't allowed to go on here yet. `both`: the way back to them can be allowed in the same press, where this is the file others can open: the question then says what that means. */
  const asking = () => {
    const yes = !covered();
    const news = before.filter(([id]) => !allowed(id));
    return { yes, news, always: yes && mayAlways, both: now.shared && !(yes && mayAlways) && news.length > 0 && news.every(([id]) => id !== MORE) };
  };
  // As it was asked, before this answer is kept.
  const asked = asking();
  if (how === "file" || how === "always") {
    if (how === "always" && mayAlways) grants.apps[now.app] = { name: appName, at: Date.now() };
    else grants.files[file] = { app: now.app, name, appName, role: now.role, ...(now.shared && { shared: true as const }), at: Date.now() };
    kept.put(grants);
  }
  if (how && said.how) {
    // The answer is for the files its question named, as they were then: one read since is asked about, in both directions.
    const named = asked.news.filter(([id]) => said.named.includes(yesFor(id))).map(([id]) => id);
    talk.went[file] = [...new Set([...still(talk, talk.went[file]), ...named.map((id) => yesFor(id) + (said.coded ? CODE : ""))])];
    // The way back too, said in the same press: only where the question offered it, and it named no code there.
    if (said.both && asked.both) for (const id of named) talk.went[id] = [...new Set([...(talk.went[id] ?? []), into(shown(talk, file, alone), talk.reads[id]!.alone)])];
  }
  const { yes, news, always, both: offered } = asking();
  if (yes || news.length) {
    // What this answer allowed is kept before the rest is asked.
    if (how) kept.putChat(chat, talk);
    const { named, ...called } = asks(talk, news.map(([id]) => id), (id) => yesFor(id));
    return { ask: { yes, always, ...called, named: [itself, ...named], viewer: now.role === "viewer", shared: yes && now.shared, both: offered } };
  }
  if (read(talk, file, name, now.alone) || how) {
    // Its room is for what it read last.
    fold(talk);
    kept.putChat(chat, talk);
  }
  return { ok: true };
}
/** The same for the first app a conversation makes, or changes. */
/** `named`: the person's yes, with the files its question named, as `shown` names them; undefined to ask only. The yes is for those, and no file read since. */
export function decideDraft(kept: Pick<AssistantFiles, "talk" | "putChat">, chat: string, named: readonly string[] | undefined, worked?: boolean): AssistantMay {
  const talk = kept.talk(chat, worked === true);
  const ids = Object.keys(talk.reads);
  const news = () => ids.filter((id) => !talk.went[DRAFTS]?.includes(shown(talk, id)));
  if (named) {
    const allowed = news().map((id) => shown(talk, id)).filter((yes) => named.includes(yes));
    // An answer that allows nothing writes nothing: a record begun by it would pass for one of a conversation that read no file.
    if (allowed.length) {
      talk.went[DRAFTS] = [...still(talk, talk.went[DRAFTS]), ...allowed];
      kept.putChat(chat, talk);
    }
  }
  const left = news();
  return left.length ? { ask: { yes: false, always: false, ...asks(talk, left, (id) => shown(talk, id)), viewer: false, shared: false } } : { ok: true };
}

/**
 * GET: what the person allowed. POST { do }: "may" a call go ({ chat, app, file, name, appName, code?, how?, named?, both?, coded? }), may a conversation make an app
 * ("draft" { chat, said?, named? }), or it was copied ("copied" { from, to }); each with `worked`, the assistant's word that the conversation
 * (the one copied from) has worked in files, and "copied" with `toWorked` for the one copied to. "deleted" { chat } takes its record
 * away. DELETE { file } or { app } takes a yes back.
 * `stopped`: the emergency stop is set (ALTO_ASSISTANT_STOP), and no call may go and no app be made or changed, for anybody. Each such step asks here first, so it holds from the next one, in open pages too.
 */
export async function assistantFilesRoute(request: Request, user: string, exports: CloudExports, readBody: () => Promise<Record<string, unknown>>, stopped: boolean): Promise<Response> {
  const workspace = exports.Workspace.getByName(user);
  if (request.method === "GET") return json(await workspace.assistantGrants());
  let body: Record<string, unknown>;
  try {
    body = await readBody();
  } catch {
    return fail("bad-request", "Send a JSON object.", 400);
  }
  const word = (v: unknown, is: RegExp) => (typeof v === "string" && is.test(v) ? v : undefined);
  if (request.method === "DELETE") return json(await workspace.assistantForget({ file: typeof body.file === "string" ? body.file : undefined, app: typeof body.app === "string" ? body.app : undefined }));
  if (request.method !== "POST") return fail("not-found", "Not found", 404);
  const chat = word(body.chat ?? body.from, CHAT);
  if (!chat) return fail("bad-request", "Name the conversation.", 400);
  if (body.do === "deleted") {
    await workspace.assistantDeleted({ chat });
    return json({ ok: true });
  }
  if (body.do === "copied") {
    const to = word(body.to, CHAT);
    if (!to) return fail("bad-request", "Name the copy.", 400);
    await workspace.assistantCopied(chat, to, body.worked === true, body.toWorked === true);
    return json({ ok: true });
  }
  // An answer without the names it was shown allows nothing.
  const names = (v: unknown): string[] => (Array.isArray(v) ? v.filter((id: unknown): id is string => typeof id === "string").slice(0, READS_MAX + 2) : []);
  if (stopped && (body.do === "may" || body.do === "draft")) return fail("stopped", "Alto's assistant can't work in files and apps at the moment, for anybody. We stopped it while we look into a problem.", 403);
  if (body.do === "draft") return json(await workspace.assistantDraft(chat, body.said === true ? names(body.named) : undefined, body.worked === true));
  const { app, file, how } = body;
  if (body.do !== "may" || typeof app !== "string" || !parseDid(app) || typeof file !== "string" || (how !== undefined && how !== "file" && how !== "always" && how !== "on")) return fail("bad-request", "Name the app and the file.", 400);
  const now = await look(exports, user, app, file);
  if (!now) return fail("no-access", "This file can't be opened any more.", 403);
  const base = { chat, app, file, name: cleanText(body.name, 200) ?? "a file", appName: cleanText(body.appName, 40) ?? "this app", ...(body.worked === true && { worked: true }), ...(body.code === true && { code: true as const }) };
  const named = names(body.named);
  const asked: Asked = how ? { ...base, how: how as How, named, ...(body.both === true && { both: true }), ...(body.coded === true && { coded: true as const }) } : base;
  return json(await workspace.assistantMay(now, asked));
}
