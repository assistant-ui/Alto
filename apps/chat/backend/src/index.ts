// Chat's LiveWorker (alto.actors.Chat): one person's conversations with the assistant, in their home file. The page's
// door is /sw, the list and the commands over Statewire (host.ts), and by the page's liveWorker.call, `messages`: what
// was said in one conversation. Who calls is the person the platform verified, with their role on the file; nobody gets
// in without one.
import { DurableObject } from "cloudflare:workers";
import type { Message } from "./chat";
import { chatHost, Store } from "./host";

export class Chat extends DurableObject {
  #store = new Store((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray());
  #host: ((request: Request) => Promise<Response>) | undefined;

  /** A conversation's messages, oldest first, after `after`; `next`: where the rest goes on. */
  messages(chat: unknown, after: unknown = 0): { messages: Message[]; next?: number } {
    return this.#store.messages(String(chat), Number(after) || 0);
  }

  fetch(request: Request): Promise<Response> {
    // Built on the first request: env.alto is ready then.
    return (this.#host ??= chatHost(this.#store, this.env, this.ctx.storage.sql))(request);
  }
}
