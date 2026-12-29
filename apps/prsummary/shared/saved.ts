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

/** The most summaries a file keeps: one more pushes its oldest out. */
export const MAX = 100;

/** Whether two refs name one PR: GitHub ignores capitals in owner and repo names. */
export const sameRef = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Which summaries stand for `entry`: of the same PR, from a read that started later, and not `replacing`, the one there when this run began. */
export const newer = (entry: Saved, replacing?: { key: string; at: number }) => (p: Saved) =>
  sameRef(p.ref, entry.ref) && (p.read ?? p.at) > (entry.read ?? entry.at) && !(replacing && p.key === replacing.key && p.at === replacing.at);
