// The conversations with the assistant (pages/DevAsk.tsx useDevAssistant: Developer's, and Alto's on Home), kept on
// this device in a database of their own, as dev apps are (dev-store.ts): each under its first question, with what was
// said. They outlast the page, so the assistant's History lists them.
import type { ThreadMessage } from "@assistant-ui/react";
import { committed, connection, req } from "./db.ts";
import { nameFor } from "./storage-move";

/** A message as assistant-ui hands one to be kept: the message, and the one it answers. */
export type ChatMessage = { message: ThreadMessage; parentId: string | null };

export interface Chat {
  id: string;
  /** Its first question, once asked. */
  title?: string;
  /** What assistant-ui keeps on the thread: the dev app it is about (`app`). */
  custom?: Record<string, unknown>;
  /** When it was last added to. */
  at: number;
  messages: ChatMessage[];
}

const STORE = "chats";
const db = connection(() => {
  const open = indexedDB.open(nameFor("alto-chats"), 1);
  open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: "id" });
  return open;
});
const store = async (mode: IDBTransactionMode) => (await db.transaction(STORE, mode)).objectStore(STORE);

/** Every conversation, the one added to last first. */
export const listChats = async (): Promise<Chat[]> => ((await req((await store("readonly")).getAll())) as Chat[]).sort((a, b) => b.at - a.at);
export const getChat = async (id: string): Promise<Chat | undefined> => (await req((await store("readonly")).get(id))) as Chat | undefined;

// Told here and in the other windows, so an assistant that has the conversation open lets go of it (DevAsk.tsx).
const deleted = new EventTarget();
const channel = typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel("alto-chats");
const tell = (id: string) => void deleted.dispatchEvent(new CustomEvent("deleted", { detail: id }));
channel?.addEventListener("message", (e: MessageEvent<string>) => tell(e.data));
/** Hears each conversation deleted, by its id. */
export function onChatDeleted(fn: (id: string) => void): () => void {
  const heard = (e: Event) => fn((e as CustomEvent<string>).detail);
  deleted.addEventListener("deleted", heard);
  return () => deleted.removeEventListener("deleted", heard);
}
/** Deletes the conversation `id`, and says so when there was one. With `at`, only if nothing was added to it since. */
export async function deleteChat(id: string, at?: number): Promise<void> {
  const chats = await store("readwrite");
  const kept = (await req(chats.get(id))) as Chat | undefined;
  if (!kept || (at !== undefined && kept.at !== at)) return;
  await committed(chats.delete(id));
  tell(id);
  channel?.postMessage(id);
}

/** Changes the conversation `id`, read and written in one transaction; `make`: starts it when there is none. */
export async function updateChat(id: string, change: (chat: Chat) => Chat, make = false): Promise<void> {
  const chats = await store("readwrite");
  const kept = ((await req(chats.get(id))) as Chat | undefined) ?? (make ? { id, at: Date.now(), messages: [] } : undefined);
  if (kept) await committed(chats.put(change(kept)));
}

/** Keeps a message of the conversation `id`, unless that was deleted: a new one at its end, or in place of the one with its id. */
export const keepMessage = (id: string, item: ChatMessage) =>
  updateChat(id, (c) => ({ ...c, at: Date.now(), messages: [...c.messages.filter((m) => m.message.id !== item.message.id), item] }));
