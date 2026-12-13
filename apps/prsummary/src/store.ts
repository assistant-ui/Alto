// What PR Summaries keeps, in its own origin's localStorage on this device: the summaries written so far (newest
// first, at most MAX), and a GitHub token only if the person pasted one (the fallback while appOS has no GitHub).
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

const TOKEN = "prsummary:github-token";
const SUMMARIES = "prsummary:summaries";
const MAX = 100;

export const loadToken = () => localStorage.getItem(TOKEN) ?? "";
export const saveToken = (token: string) => localStorage.setItem(TOKEN, token);

export function loadSummaries(): Saved[] {
  try {
    const list = JSON.parse(localStorage.getItem(SUMMARIES) ?? "[]");
    return Array.isArray(list) ? list.filter((s): s is Saved => typeof s?.key === "string" && typeof s?.markdown === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Changes the summaries as saved now, not as this window last read them, so two windows can't undo each other's
 * saves and removals. Answers the list as saved.
 */
export function updateSummaries(change: (list: Saved[]) => Saved[]): Saved[] {
  const next = change(loadSummaries()).slice(0, MAX);
  localStorage.setItem(SUMMARIES, JSON.stringify(next));
  return next;
}

/** Calls `onChange` with the list when another window changes it; answers the unsubscribe. */
export function watchSummaries(onChange: (list: Saved[]) => void): () => void {
  const listener = (e: StorageEvent) => e.key === SUMMARIES && onChange(loadSummaries());
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}
