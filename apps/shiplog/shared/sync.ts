// Keeping the index (the home file's LiveWorker) up to date with GitHub. On open: the commits since
// the head it was last brought up to (`top`), from GitHub's compare, which also has the commits of branches merged
// since, however old; then the backfill, one page further back at a time, until the repository's first commit. The
// backfill pages the list from the head it began at, so a push meanwhile doesn't shift its pages. Owners and editors
// save each batch and can resume an interrupted backfill after the last saved page. `top` advances only once all new
// commits are saved. A viewer sees new commits without saving them or the backfill cursor.
import { merge, type Commit } from "./commits.ts";

export const PER_PAGE = 100;
/** At most this many commits come in one answer of the LiveWorker's index: the page asks for the rest after the last. */
export const INDEX_PAGE = 5000;

export interface Cursor {
  /** The head the backfill pages from. */
  head: string;
  /** The last page it read. */
  page: number;
}

export interface Index {
  /** Newest first. */
  commits: Commit[];
  /** The head the index was last brought up to; null before the first sync. */
  top: string | null;
  /** The backfill's place; null before it began. */
  cursor: Cursor | null;
  /** The backfill reached the first commit. */
  done: boolean;
}

export type IndexState = Partial<Pick<Index, "top" | "cursor" | "done">> & { reset?: boolean };

export interface IndexStore {
  index(): Promise<Index>;
  /** For an owner or editor, saves `commits` and the given state (replacing the repository's index on reset)
   * and returns the repository's indexed commit count. For a viewer, saves nothing and returns `commits.length`. */
  add(commits: Commit[], state?: IndexState): Promise<number>;
}

/** The repository on GitHub. Each list is PER_PAGE a page. */
export interface Github {
  /** The default branch's head. */
  head(): Promise<string>;
  /** `page` of the history of `sha`, newest first. */
  history(sha: string, page: number): Promise<Commit[]>;
  /** `page` of the commits in `head` but not in `base`, oldest first; undefined when GitHub has no `base`, or nothing the two share. */
  compare(base: string, head: string, page: number): Promise<Commit[] | undefined>;
}

/** At most this many commits go to the LiveWorker in one call (it refuses over 1000). */
const CHUNK = 500;

/** The commits in `head` but not in `base`, from every page of the compare; undefined when it has none to give (Github.compare). */
async function since(github: Github, base: string, head: string): Promise<Commit[] | undefined> {
  const pages: Commit[][] = [];
  for (let page = 1; ; page++) {
    const got = await github.compare(base, head, page);
    if (!got) return undefined;
    pages.push(got);
    if (got.length < PER_PAGE) return merge([], pages);
  }
}

export async function sync(store: IndexStore, github: Github, show: (commits: Commit[], done: boolean) => void): Promise<void> {
  const index = await store.index();
  let all = index.commits;
  let { top, cursor, done } = index;
  let reset = false;
  // Empty and not done is an index not read yet: there is no list to show.
  if (all.length || done) show(all, done);
  const head = await github.head();

  if (top && top !== head) {
    const news = await since(github, top, head);
    if (news) {
      for (let i = 0; i < news.length || i === 0; i += CHUNK) await store.add(news.slice(i, i + CHUNK), i + CHUNK >= news.length ? { top: head } : undefined);
      if (news.length) show((all = merge(all, [news])), done);
    } else {
      // A force push took `top` away: the whole history is read again, from the new head.
      top = cursor = null;
      done = false;
      reset = true;
    }
  }

  while (!done) {
    const from = cursor?.head ?? head;
    const page = (cursor?.page ?? 0) + 1;
    const got = await github.history(from, page);
    done = got.length < PER_PAGE;
    cursor = { head: from, page };
    const kept = await store.add(got, { cursor, done, ...(!top && { top: from }), reset });
    if (reset) {
      // An older worker ignores reset and can still have more than this first page.
      all = kept > got.length ? index.commits : [];
      reset = false;
    }
    show((all = merge(all, [got])), done);
  }
}
