// The conversations with Alto's earlier chat, on this device in a database of their own, as dev apps are (dev-store.ts):
// each under its first question, with what was said. Nothing adds to them any more: the Chat app shows, moves and deletes
// them (old-chats.ts).
//
// They were kept before Alto wrote down whose they are, so each is somebody's only once they said so (sayWhose), and is read,
// counted and deleted for that account alone. That is kept beside them, in the shell's own database: an Alto tab from before
// may write one again, without it. Nothing here deletes one but its person: this may be the only copy.
import { committed, connection, done, META, req, store as shellStore } from "./db.ts";
import { nameFor } from "../platform/storage/storage-move";

/**
 * What was said, as assistant-ui wrote it down: the fields that are read. A stored one has more, and parts of other types,
 * which go along to the account as they are.
 */
export interface OldMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: readonly (TextPart | { type: "tool-call"; toolName: string; args?: Record<string, unknown>; result?: unknown; isError?: boolean })[];
  /** What went with a question. */
  attachments?: readonly { name: string; content?: readonly (TextPart | { type: "image"; image: string })[] }[];
}
type TextPart = { type: "text"; text: string };
/** A message, and the one it answers. */
export type ChatMessage = { message: OldMessage; parentId: string | null };

export interface Chat {
  id: string;
  /** Its first question, once asked. */
  title?: string;
  /** What assistant-ui kept on the thread: the dev app it is about (`app`). */
  custom?: Record<string, unknown>;
  /** When it was last added to. */
  at: number;
  messages: ChatMessage[];
}

/** Whose one is, and, while that isn't known, the accounts that said it isn't theirs. */
interface Whose {
  of?: string;
  not?: string[];
}
const WHOSE = "old-chats-whose";
type All = Record<string, Whose>;
const whoseAll = async (mode: IDBTransactionMode) => {
  const meta = await shellStore(mode, META);
  return { meta, all: ((await req(meta.get(WHOSE))) as All | undefined) ?? {} };
};

const STORE = "chats";
const db = connection(() => {
  const open = indexedDB.open(nameFor("alto-chats"), 1);
  open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: "id" });
  return open;
});
const store = async (mode: IDBTransactionMode) => (await db.transaction(STORE, mode)).objectStore(STORE);

const every = async (): Promise<Chat[]> => (await req((await store("readonly")).getAll())) as Chat[];
/** Only their own answer counts: a build of Dec 28, 2026 wrote an `of` on the chat itself without asking. */
const isOf = (c: Chat, all: All) => all[c.id]?.of;
/** The conversations of `user`, the one added to last first. */
export async function listChats(user: string): Promise<Chat[]> {
  const [chats, { all }] = await Promise.all([every(), whoseAll("readonly")]);
  return chats.filter((c) => isOf(c, all) === user).sort((a, b) => b.at - a.at);
}
export async function getChat(id: string, user: string): Promise<Chat | undefined> {
  const [chat, { all }] = await Promise.all([store("readonly").then((s) => req(s.get(id)) as Promise<Chat | undefined>), whoseAll("readonly")]);
  return chat && isOf(chat, all) === user ? chat : undefined;
}
/** Those that are nobody's yet, and that `user` didn't say aren't theirs: only to ask whose they are. */
export async function freeChats(user?: string): Promise<Chat[]> {
  const [chats, { all }] = await Promise.all([every(), whoseAll("readonly")]);
  return chats.filter((c) => c.messages.length > 0 && !isOf(c, all) && !(user && all[c.id]?.not?.includes(user)));
}

/** What the person says of those that are nobody's yet: theirs from now, or not, or that they take the no back. One that got its account meanwhile, in another tab, keeps it. */
export async function sayWhose(user: string, mine: boolean | "undo"): Promise<void> {
  const chats = await every();
  const { meta, all } = await whoseAll("readwrite");
  for (const c of chats) {
    if (isOf(c, all)) continue;
    const not = (all[c.id]?.not ?? []).filter((u) => u !== user);
    if (mine === true && not.length === (all[c.id]?.not?.length ?? 0)) all[c.id] = { of: user };
    else if (mine !== true) all[c.id] = { not: mine === false ? [...not, user] : not };
  }
  meta.put(all, WHOSE);
  await done(meta.transaction);
}

/** Deletes `user`'s conversation `id`, only if nothing was added to it since `at`. */
export async function deleteChat(id: string, at: number, user: string): Promise<void> {
  if (!(await getChat(id, user))) return;
  const chats = await store("readwrite");
  const kept = (await req(chats.get(id))) as Chat | undefined;
  if (kept?.at !== at) return;
  await committed(chats.delete(id));
}
