// The conversations of Alto's own chat, from before this app: they are in this browser, in Alto's database. Alto gives
// them to this app alone, once the person pressed yes (workers/dashboard/src/lib/old-chats.ts), and keeps its own as they
// are. Here each becomes one of Chat's, under the id it had, so moving them again adds nothing twice.
import type { ThreadMessage } from "@assistant-ui/react";
import { CloudError } from "@alto-os/sdk";
import { MAX_MESSAGE, type Attached, type Made, type Message, type Part } from "../backend/src/chat";
import type { Brought } from "../backend/src/host";
import { cut, cutAll, cutOutput } from "./assistant";
import { attach } from "./files";

/** One as Alto keeps it: each message with the one it follows. */
interface Old {
  id: string;
  title?: string;
  at: number;
  made?: Made;
  messages: { message: ThreadMessage; parentId: string | null }[];
}

/** Asks Alto: this message is Chat's own, not the SDK's. Nothing where no Alto answers, or one from before it. */
function ask<T>(take: true | string | undefined, wait: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    const end = () => (clearTimeout(late), removeEventListener("message", hear));
    const hear = (e: MessageEvent) => {
      if (e.source !== window.parent || e.data?.type !== "alto:old-chats:reply" || e.data.id !== id) return;
      end();
      if (e.data.error) reject(new CloudError(e.data.error, e.data.message));
      else resolve(e.data as T);
    };
    const late = setTimeout(() => (end(), reject(new Error("Alto didn't answer."))), wait);
    addEventListener("message", hear);
    window.parent.postMessage({ type: "alto:old-chats", id, ...(take !== undefined && { take }) }, "*");
  });
}

/** How many there are in this browser. */
export const countOld = async (): Promise<number> => (window.parent === window ? 0 : ((await ask<{ count?: number }>(undefined, 10_000)).count ?? 0));

/** An id as Chat's file takes one. */
const idOf = (id: string) => id.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64) || crypto.randomUUID();

/** A picture or text file that went with a question. One that can't be kept leaves its name. */
async function attached(name: string, part: { type: string; image?: string; text?: string }): Promise<Attached | undefined> {
  if (part.type === "text" && part.text) return { name, type: "text", data: part.text.slice(0, 100_000) };
  if (part.type !== "image" || !part.image?.startsWith("data:")) return undefined;
  try {
    return await attach(new File([await (await fetch(part.image)).blob()], name, { type: /^data:([^;,]+)/.exec(part.image)![1] }));
  } catch {
    return { name, type: "text", data: "[This picture couldn't be moved here.]" };
  }
}

/** The conversation's messages as it stood last: an answer written again, or a question asked otherwise, leaves the older one out. */
function line({ messages }: Old): ThreadMessage[] {
  const by = new Map(messages.map((m) => [m.message.id, m]));
  const last: ThreadMessage[] = [];
  for (let m: Old["messages"][number] | undefined = messages[messages.length - 1]; m; m = m.parentId ? by.get(m.parentId) : undefined) {
    by.delete(m.message.id);
    last.unshift(m.message);
  }
  return last;
}

async function messageOf(m: ThreadMessage): Promise<Message | undefined> {
  const id = idOf(m.id);
  if (m.role === "user") {
    const text = m.content.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");
    const files: Attached[] = [];
    for (const a of m.attachments ?? []) for (const p of a.content ?? []) files.push(...[await attached(a.name, p as { type: string })].filter((f) => !!f));
    // What doesn't fit in one message goes from its end.
    while (files.length && JSON.stringify(files).length + text.length > MAX_MESSAGE - 10_000) files.pop();
    return text || files.length ? { id, from: "person", text: text.slice(0, MAX_MESSAGE / 4), ...(files.length && { files }) } : undefined;
  }
  if (m.role !== "assistant") return undefined;
  const parts = m.content.flatMap((p): Part[] => {
    if (p.type === "text") return p.text ? [{ type: "text", text: p.text.slice(0, MAX_MESSAGE / 4) }] : [];
    if (p.type !== "tool-call") return [];
    const input = cutAll((p.args ?? {}) as Record<string, unknown>);
    return [{ type: "step", name: p.toolName, input, ...(p.isError ? { error: cut(String(p.result)) } : p.result === undefined ? {} : { output: cutOutput(p.result) }) }];
  });
  return parts.length ? { id, from: "assistant", parts } : undefined;
}

/** What is sent in one call. */
const BATCH = 700_000;

/** Moves them all; `tell` hears how many are done. Throws at the first that can't be moved: those before it are there. */
export async function moveOld(bring: (chat: Brought, messages: Message[], last: boolean) => Promise<{ had: boolean }>, tell: (done: number, all: number) => void): Promise<number> {
  const { ids } = await ask<{ ids: string[] }>(true, 30_000);
  tell(0, ids.length);
  for (const [i, id] of ids.entries()) {
    const { chat } = await ask<{ chat?: Old }>(id, 30_000);
    // Deleted meanwhile.
    if (chat) {
      const messages: Message[] = [];
      for (const m of line(chat)) messages.push(...[await messageOf(m)].filter((m) => !!m));
      const first = messages.find((m) => m.from === "person");
      const head: Brought = { id: idOf(chat.id), title: chat.title || (first?.from === "person" && first.text) || "", at: chat.at, ...(chat.made && { made: chat.made }) };
      let some: Message[] = [];
      let size = 0;
      for (const m of messages) {
        const n = JSON.stringify(m).length;
        if (some.length && size + n > BATCH) {
          if ((await bring(head, some, false)).had) break;
          [some, size] = [[], 0];
        }
        some.push(m);
        size += n;
      }
      if (some.length) await bring(head, some, true);
    }
    tell(i + 1, ids.length);
  }
  return ids.length;
}
