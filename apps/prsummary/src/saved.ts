// A summary as PR Summaries keeps it, in the person's file (backend/index.ts) or, signed out, in this browser (store.ts).
export type Saved = {
  key: string;
  /** owner/repo#n as first typed; the same PR in other capitals is the same summary (sameRef). */
  ref: string;
  title: string;
  url: string;
  headSha: string;
  markdown: string;
  /** When it was written. */
  at: number;
  /** When the read it came from started (none in summaries written before this was kept). */
  read?: number;
};

/** Whether two refs name one PR: GitHub ignores capitals in owner and repo names. */
export const sameRef = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
