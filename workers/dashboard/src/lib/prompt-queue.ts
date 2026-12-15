// appOS's own questions, one at a time per kind (PermissionPrompts shows the first of each): a permission, an install,
// a file owner's question, a connection, an install from a URL. Each kind keeps its queue here.

/** A question waiting for its answer: `answer` gets what the dialog says (dismissed is the kind's no). */
export type Queued<A extends unknown[]> = { id: number; answer: (...answer: A) => void };

export interface PromptQueue<P extends Queued<A>, A extends unknown[] = Parameters<P["answer"]>> {
  /** The question showing now. */
  current: () => P | undefined;
  /** Every question waiting, the one showing first. */
  queued: () => readonly P[];
  /** Calls `fn` whenever the queue changes; returns its removal. */
  on: (fn: () => void) => () => void;
  /** Queues a question; resolves with its answer. */
  ask: (prompt: Omit<P, "id" | "answer">) => Promise<A>;
  /** The dialog's answer to question `id`; a question already answered is left be. */
  answer: (id: number, ...answer: A) => void;
  /** Answers every waiting question that `match`es with `answer`, as if its dialog had. */
  answerWhere: (match: (p: P) => boolean, ...answer: A) => void;
  /** Tells the listeners something else they show changed (permissions.ts: its AI notices). */
  changed: () => void;
}

export function promptQueue<P extends Queued<A>, A extends unknown[] = Parameters<P["answer"]>>(): PromptQueue<P, A> {
  let queue: P[] = [];
  let seq = 0;
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((fn) => fn());
  return {
    current: () => queue[0],
    queued: () => queue,
    on: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    ask: (prompt) =>
      new Promise<A>((resolve) => {
        queue.push({ ...prompt, id: ++seq, answer: (...a: A) => resolve(a) } as P);
        changed();
      }),
    answer: (id, ...a) => {
      const p = queue.find((q) => q.id === id);
      if (!p) return;
      queue = queue.filter((q) => q.id !== id);
      p.answer(...a);
      changed();
    },
    answerWhere: (match, ...a) => {
      const hit = queue.filter(match);
      if (!hit.length) return;
      queue = queue.filter((q) => !hit.includes(q));
      for (const p of hit) p.answer(...a);
      changed();
    },
    changed,
  };
}
