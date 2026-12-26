// The conversations with Alto's earlier chat, on this device in a database of their own, as dev apps are (dev-store.ts):
// each under its first question, with what was said. Nothing adds to them any more: the Chat app shows, moves and deletes
// them (old-chats.ts).
import type { ThreadMessage } from "@assistant-ui/react";
import { committed, connection, req } from "./db.ts";
import { nameFor } from "./storage-move";

/** A message as assistant-ui handed one to be kept: the message, and the one it answers. */
type ChatMessage = { message: ThreadMessage; parentId: string | null };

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

/** Deletes the conversation `id`, only if nothing was added to it since `at`. */
export async function deleteChat(id: string, at: number): Promise<void> {
  const chats = await store("readwrite");
  const kept = (await req(chats.get(id))) as Chat | undefined;
  if (kept?.at !== at) return;
  await committed(chats.delete(id));
}
