// The person's conversations in the assistant's panel: Chat's page there tells them (apps/chat/src/panel.ts, which has the
// messages) and hears which one was picked in the head (history-button.tsx). Chat's alone, and only in the panel's frame
// (messages/watches.ts).
import { MAX_CHATS, MAX_TITLE, type Listed } from "../../../../../apps/chat/shared/chat";
import { fileName } from "../../lib/shown-name";

/** What a conversation without a title is called: Alto's word, not a name. */
export const UNTITLED = "Untitled";

/** What the page said, as far as it is what it should be. */
function read({ chats, open, earlier }: Record<string, unknown>): Listed {
  return {
    ...(Array.isArray(chats) && {
      chats: chats.slice(0, MAX_CHATS).flatMap((c: Partial<Record<"id" | "title" | "at" | "pinned" | "forked" | "running", unknown>> | null) =>
        typeof c?.id === "string" && typeof c.title === "string" && typeof c.at === "number"
          ? [{ id: c.id, title: fileName(c.title.slice(0, MAX_TITLE)) ?? UNTITLED, at: c.at, ...(c.pinned === true && { pinned: true as const }), ...(c.forked === true && { forked: true as const }), ...(c.running === true && { running: true as const }) }]
          : [],
      ),
    }),
    ...(typeof open === "string" && { open }),
    ...(earlier === true && { earlier }),
  };
}

type Post = (message: { type: "alto:chats"; go?: string | null }) => void;

export interface History {
  /** What the page in the panel has; undefined while there is none that says so. */
  get(): Listed | undefined;
  subscribe(fn: () => void): () => void;
  /** The page behind `post` said this. */
  told(data: Record<string, unknown>, post: Post): void;
  /** That page is gone. */
  left(post: Post): void;
  /** Shows the conversation, or a new one. */
  go(id: string | null): void;
}
export function history(): History {
  let now: Listed | undefined;
  let page: Post | undefined;
  const heard = new Set<() => void>();
  const set = (next: Listed | undefined) => {
    now = next;
    for (const fn of heard) fn();
  };
  return {
    get: () => now,
    subscribe: (fn) => (heard.add(fn), () => void heard.delete(fn)),
    told(data, post) {
      // A page's first word, again when it reloads: its list is in the head from then on.
      if (data.hello === true) {
        page = post;
        post({ type: "alto:chats" });
        return set({});
      }
      if (page === post) set(read(data));
    },
    left(post) {
      // The next page may have come before it went.
      if (page !== post) return;
      page = undefined;
      set(undefined);
    },
    go: (id) => page?.({ type: "alto:chats", go: id }),
  };
}
