// The files one agent's tool calls run in. A file with a call keeps its box slot, and a tool call may take ten minutes: one
// agent with a call in every file would leave no slot for anybody else's.

/** `atOnce`: the most files of one agent's at once. `waitMs`: how long a call to one more waits for another to end. */
export function createAgentFiles(atOnce: number, waitMs: number) {
  /** By agent, the calls in each file. */
  const running = new Map<string, Map<string, number>>();
  const waiting = new Set<() => void>();
  return {
    /** Counts a call of `agent` to `file`, as soon as it may run: what it returns ends it. Undefined when it may not. */
    async begin(agent: string, file: string): Promise<(() => void) | undefined> {
      const files = running.get(agent) ?? new Map<string, number>();
      running.set(agent, files);
      for (const until = performance.now() + waitMs; !files.has(file) && files.size >= atOnce; ) {
        const left = until - performance.now();
        if (left <= 0) return undefined;
        await new Promise<void>((resolve) => {
          const go = () => {
            clearTimeout(timer);
            waiting.delete(go);
            resolve();
          };
          const timer = setTimeout(go, left);
          waiting.add(go);
        });
      }
      files.set(file, (files.get(file) ?? 0) + 1);
      return () => {
        const left = files.get(file)! - 1;
        if (left) files.set(file, left);
        else files.delete(file);
        for (const go of [...waiting]) go();
      };
    },
  };
}
