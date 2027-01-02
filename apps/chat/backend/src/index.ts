// Chat's LiveWorker (alto.actors.Chat): one person's conversations with the assistant, in their home file. The page's
// door is /sw, the list and the commands over Statewire (host.ts), and by the page's liveWorker.call, `messages`: what
// was said in one conversation; what came whole from Alto's earlier chat is at /old (originals.ts). Who calls is the person
// the platform verified, with their role on the file; nobody gets in without one.
import { DurableObject } from "cloudflare:workers";
import type { Head, Message } from "../../shared/chat";
import { chatHost, Store } from "./host";
import { Originals, type Blobs } from "./originals";

type Env = { alto?: { blobs?: Blobs; caller(): { roles: string[] } | undefined } };

export class Chat extends DurableObject<Env> {
  #sql = (query: string, ...bindings: unknown[]) => this.ctx.storage.sql.exec(query, ...bindings).toArray();
  #store = new Store(this.#sql);
  #originals = new Originals(this.#sql, () => this.env.alto?.blobs);
  #host: ((request: Request) => Promise<Response>) | undefined;

  /** A conversation's messages, oldest first, after `after`; `next`: where the rest goes on. `head`: as the list has it now, none where it isn't in it. `now`: the file's clock, which `at` is told by. */
  messages(chat: unknown, after: unknown = 0): { messages: Message[]; next?: number; head?: Head; now: number } {
    return { ...this.#store.messages(String(chat), Number(after) || 0), head: this.#store.heads(String(chat))[0], now: Date.now() };
  }

  /** Every conversation by name, the last added to first, for Alto (its runtime/live-workers/files.ts chatNames). The file is one person's: only they read it. */
  titles(): { id: string; title: string }[] {
    return this.#store.heads().map(({ id, title }) => ({ id, title }));
  }

  fetch(request: Request): Promise<Response> {
    if (new URL(request.url).pathname.startsWith("/old/")) return this.#originals.fetch(request, this.env.alto?.caller());
    // Built on the first request: env.alto is ready then.
    return (this.#host ??= chatHost({ store: this.#store, originals: this.#originals, atomic: (work) => this.ctx.storage.transactionSync(work) }, this.env, this.ctx.storage.sql))(request);
  }
}
