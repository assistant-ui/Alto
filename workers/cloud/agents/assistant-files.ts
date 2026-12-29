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
// nobody else can open either; and so is the first app it makes, which can send what it holds anywhere. A file in another
// maker's app counts as one that others can open: what its tools answer is that maker's words.
//
// In doubt it asks: a conversation whose record is gone, and files it read too long ago to be kept by name, count as read
// and open to others.
import { fail, json } from "../answers";
import { appRunner, appStore, storageDid } from "../identity/did/did-alias";
import { cleanText } from "../../dashboard/src/lib/shown-name";
import { parseLiveWorkerId, type Role } from "../../dashboard/src/lib/live-workers/model";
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
/** What a conversation read, by the file's id, and for each place it went on to, what it had read as the person said yes. `alone`: it was theirs, and nobody else's, then. */
interface Chat {
  reads: Record<string, { name: string; alone: boolean }>;
  went: Record<string, string[]>;
  at: number;
}
/** What the shell is to ask. `always`: with "Always in <app>". `yes`: they never said it may work here. `from`: the files this conversation has read that they are to know of. `shared`: others can open the file it would begin to work in. */
export type AssistantAsk = { yes: boolean; always: boolean; from: string[]; viewer: boolean; shared: boolean };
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
  chat(id: string): Chat {
    return this.#kv.get<Chat>(`assistant-chat:${id}`) ?? { reads: {}, went: {}, at: 0 };
  }
  putChat(id: string, chat: Chat) {
    const fresh = chat.at === 0;
    this.#kv.put(`assistant-chat:${id}`, { ...chat, at: Date.now() });
    if (!fresh) return;
    const all = [...this.#kv.list<Chat>({ prefix: "assistant-chat:" })];
    for (const [key] of all.sort((a, b) => a[1].at - b[1].at).slice(0, Math.max(0, all.length - CHATS_MAX))) this.#kv.delete(key);
  }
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
async function look(exports: any, user: string, app: string, file: string): Promise<Look | undefined> {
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
type Asked = { chat: string; app: string; file: string; name: string; appName: string; how?: How } & Worked;
/** `worked`: the assistant says this conversation has worked in files before. Without a record of it here, what it read isn't known. */
type Worked = { worked?: boolean };
/** The conversation's record, which stands for files nobody can name where it is gone and the conversation worked in some. */
export function talkOf(kept: Pick<AssistantFiles, "chat">, chat: string, worked: boolean | undefined): Chat {
  const talk = kept.chat(chat);
  if (!talk.at && worked) talk.reads[MORE] = OTHER_FILES;
  return talk;
}
/** Whether the call may go, by what stands now. With a yes that covers it, and with one just given, the file counts as read. */
export function decide(kept: Pick<AssistantFiles, "grants" | "put" | "chat" | "putChat">, now: Look, { chat, file, name, appName, how, worked }: Asked): AssistantMay {
  const grants = kept.grants();
  const talk = talkOf(kept, chat, worked);
  const own = now.role === "owner";
  // "Always" is for what is theirs alone: `alone` says so only of an owner's file in an app of Alto's.
  const mayAlways = own && now.alone && isAltoApp(now.app);
  if (how === "file" || how === "always") {
    if (how === "always" && mayAlways) grants.apps[now.app] = { name: appName, at: Date.now() };
    else grants.files[file] = { app: now.app, name, appName, role: now.role, ...(now.shared && { shared: true as const }), at: Date.now() };
    kept.put(grants);
  }
  const given = grants.files[file];
  const yes = !((given && given.app === now.app && RANK[given.role] >= RANK[now.role] && (given.shared || !now.shared)) || (mayAlways && grants.apps[now.app]));
  const before = Object.entries(talk.reads).filter(([id, r]) => id !== file && !(r.alone && now.alone));
  if (how) talk.went[file] = before.map(([id]) => id);
  const from = before.filter(([id]) => !talk.went[file]?.includes(id)).map(([, r]) => r.name);
  if (yes || from.length) return { ask: { yes, always: yes && mayAlways, from, viewer: now.role === "viewer", shared: yes && now.shared } };
  const was = talk.reads[file];
  if (how || !was || (was.alone && !now.alone)) {
    talk.reads[file] = { name, alone: now.alone };
    // Its room is for what it read last: with more than that, the first ones count as one that others can open.
    const ids = Object.keys(talk.reads);
    if (ids.length > READS_MAX) {
      delete talk.reads[ids.find((id) => id !== MORE)!];
      talk.reads[MORE] = OTHER_FILES;
      // It stands for one more file now: where the person let it go on with the others, they are asked again.
      for (const [to, from] of Object.entries(talk.went)) talk.went[to] = from.filter((id) => id !== MORE);
    }
    kept.putChat(chat, talk);
  }
  return { ok: true };
}
/** The same for the first app a conversation makes, or changes. */
export function decideDraft(kept: Pick<AssistantFiles, "chat" | "putChat">, chat: string, said: boolean, worked?: boolean): AssistantMay {
  const talk = talkOf(kept, chat, worked);
  const ids = Object.keys(talk.reads);
  if (said) {
    talk.went[DRAFTS] = ids;
    kept.putChat(chat, talk);
  }
  const from = ids.filter((id) => !talk.went[DRAFTS]?.includes(id)).map((id) => talk.reads[id]!.name);
  return from.length ? { ask: { yes: false, always: false, from, viewer: false, shared: false } } : { ok: true };
}

/**
 * GET: what the person allowed. POST { do }: "may" a call go ({ chat, app, file, name, appName, how? }), may a conversation make an app
 * ("draft" { chat, said? }), or it was copied ("copied" { from, to }); each with `worked`, the assistant's word that the conversation
 * (the one copied from) has worked in files. DELETE { file } or { app } takes a yes back.
 */
export async function assistantFilesRoute(request: Request, user: string, exports: any, readBody: () => Promise<Record<string, unknown>>): Promise<Response> {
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
  if (body.do === "copied") {
    const to = word(body.to, CHAT);
    if (!to) return fail("bad-request", "Name the copy.", 400);
    await workspace.assistantCopied(chat, to, body.worked === true);
    return json({ ok: true });
  }
  if (body.do === "draft") return json(await workspace.assistantDraft(chat, body.said === true, body.worked === true));
  const { app, file, how } = body;
  if (body.do !== "may" || typeof app !== "string" || !parseDid(app) || typeof file !== "string" || (how !== undefined && how !== "file" && how !== "always" && how !== "on")) return fail("bad-request", "Name the app and the file.", 400);
  const now = await look(exports, user, app, file);
  if (!now) return fail("no-access", "This file can't be opened any more.", 403);
  const asked: Asked = { chat, app, file, name: cleanText(body.name, 200) ?? "a file", appName: cleanText(body.appName, 40) ?? "this app", ...(how && { how: how as How }), ...(body.worked === true && { worked: true }) };
  return json(await workspace.assistantMay(now, asked));
}
