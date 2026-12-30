// Loading Browse's file index and Trash from the shell, polling while hosts or apps are still answering, and reading per-app metadata on demand.
import { alto, CloudError, type FileIndex, type TrashedFile } from "@alto-os/sdk";
import { errorText } from "alto-ui/error-text";
import { withoutTrashed } from "alto-ui/files";
import { type Toast } from "alto-ui/kit";
import { named } from "alto-ui/named";
import { askFor, canSay, onSaid, readTools, saidOf, toolCount, type Told } from "alto-ui/app-info/says";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Filter } from "./facets";
import { isComing, joining, keepingWhile, listsApps, othersComing, peopleComing, says, saysTools, settled, silentApps, unlistedOf, type Entry, type Made, type Place } from "./files";
import type { TableColumns, View } from "./browse-context";

const NO_TRASH: TrashedFile[] = [];

export const cancelled = (e: unknown) => e instanceof CloudError && e.code === "cancelled";

/**
 * Does it to each in turn, and once all have been tried throws the first failure, of several with the names of what failed: a no to Alto's question only where nothing failed.
 * `several`: they are some of several things the person acted on, so even one alone is named. `left` is told what wasn't done, where the others were.
 */
export async function each<T>(all: T[], nameOf: (one: T) => string, work: (one: T) => Promise<unknown> | undefined, { several = all.length > 1, left }: { several?: boolean; left?: (undone: T[]) => void } = {}) {
  const undone: T[] = [];
  const names: string[] = [];
  const failed: unknown[] = [];
  for (const one of all) await work(one)?.catch((e: unknown) => (undone.push(one), failed.push(e), cancelled(e) || names.push(nameOf(one) || "an item")));
  if (undone.length && undone.length < all.length) left?.(undone);
  const first = failed.find((e) => !cancelled(e)) ?? failed[0];
  if (names.length && several) throw new Error(`Failed for: ${named(names)}. ${errorText(first)}`);
  if (failed.length) throw first;
}

/** What is selected once some of several weren't done: those alone, so the same again does only them. As it is, if the person has selected something else since `was`. */
export const leaving = (was: string[], undone: string[]) => (is: string[]) => (is.length === was.length && is.every((id, i) => id === was[i]) ? undone : is);

export type Say = (text: string, problem?: boolean, action?: Toast["action"]) => void;

/** Keeps the file index and Trash fresh from `alto.files.*()`, polling hosts that are still answering. */
export function useBrowseIndex(say: Say) {
  const [listed, setListed] = useState<FileIndex>();
  /** Undefined until it is read: it comes from the cloud, and the files already known don't wait for it. */
  const [binned, setBinned] = useState<TrashedFile[] | "failed">();
  const trash = Array.isArray(binned) ? binned : NO_TRASH;
  // What is in Trash isn't in its folder any more, though the list may have been read before.
  const index = useMemo(() => listed && withoutTrashed(listed, trash), [listed, trash]);
  const [failed, setFailed] = useState<string>();

  /** Listings started: only the newest one's answer shows (an older one may answer after a change). */
  const reads = useRef(0);
  const made = useRef<Made>({ ids: [], copies: [], since: Infinity });
  const list = useCallback(async () => {
    const n = ++reads.current;
    try {
      const listed = await alto.files.all();
      if (n !== reads.current) return;
      const own = made.current;
      setListed((was) => joining(keepingWhile(listed, was), was, own));
      made.current = unlistedOf(own, listed);
      setFailed(undefined);
    } catch (e) {
      if (n !== reads.current) return;
      setFailed(e instanceof CloudError && e.code === "forbidden" ? "Alto lets only its own file apps list your files." : `Couldn't list your files. ${errorText(e)}`);
    }
  }, []);
  const trashReads = useRef(0);
  const load = useCallback(async () => {
    const n = ++trashReads.current;
    // One that can't be read again stays as it was.
    void alto.files.trash().then((files) => void (n === trashReads.current && setBinned(files)), () => void (n === trashReads.current && setBinned((was) => was ?? "failed")));
    setListed(settled);
    await list();
  }, [list]);
  // A host was still being asked, or an app's files, or who is in the shared ones: again in a moment, until each has answered or been given up on.
  // An app that didn't answer is asked again too, a few times, each after a longer wait.
  const tries = useRef(0);
  useEffect(() => {
    if (!listed || failed) return;
    const coming = isComing(listed) || peopleComing(listed) || othersComing(listed);
    if (!coming && !silentApps(listed)) return void (tries.current = 0);
    if (!coming && tries.current === 5) return;
    const again = setTimeout(list, coming ? 300 : 5000 * 2 ** tries.current++);
    return () => clearTimeout(again);
  }, [listed, failed, list]);
  useEffect(() => {
    void load();
    // Back from another app: what changed there.
    const back = () => void (document.visibilityState === "visible" && load());
    document.addEventListener("visibilitychange", back);
    // Back from Alto's own sidebar beside this: what was pinned or unpinned there.
    const beside = () => void list();
    window.addEventListener("focus", beside);
    return () => (document.removeEventListener("visibilitychange", back), window.removeEventListener("focus", beside));
  }, [load, list]);

  /** Does it, says why if it couldn't, and lists again either way. A no to Alto's own question is not a failure. */
  async function run(work: () => Promise<unknown>, failing: string) {
    try {
      await work();
    } catch (e) {
      if (!cancelled(e)) say(`${failing} ${errorText(e)}`, true);
    }
    await load();
  }

  /** Out of Trash, back where they were or for good: each goes from the page once Alto has done it. */
  async function outOfTrash(files: TrashedFile[], work: () => Promise<unknown>) {
    await work();
    setBinned((was) => (Array.isArray(was) ? was.filter((t) => !files.some((f) => f.key === t.key && f.deleted === t.deleted)) : was));
  }

  return { listed, setListed, index, binned, trash, failed, made, list, load, run, outOfTrash };
}

/** Reads per-app tools, permissions, connections, dependencies and update state for the apps in view or filtered on. */
export function useAppMetadata({
  index,
  place,
  query,
  view,
  filter,
  columns,
  all,
  entries,
  page,
  picked,
}: {
  index: FileIndex | undefined;
  place: Place;
  query: string;
  view: View;
  filter: Filter;
  columns: TableColumns;
  all: Entry[];
  entries: Entry[];
  page: { at: number; size: number };
  picked: Entry | undefined;
}) {
  // The table counts the tools of the apps in it, and a filter by them does in any view.
  const [, setCounted] = useState(0);
  const byTools = !!(filter.tools?.length || filter.start?.length);
  const onPage = new Set(entries.slice(page.at * page.size, (page.at + 1) * page.size));
  const unread = index && saysTools(index) && (view === "table" || byTools) ? all.flatMap((e) => (e.kind === "app" && !e.app.soon && toolCount(e.app) === undefined ? [e.app] : [])) : [];
  const unreadKeys = unread.map((a) => `${a.key} ${a.version ?? ""}`).join("\n");
  useEffect(() => {
    for (const app of unread) void readTools(app).catch(() => {}).then(() => setCounted((n) => n + 1));
  }, [unreadKeys]);
  // What else its columns say of an app is asked only for the ones on the page, and for a filter by it, of all.
  const wanted = (["publisher", "permissions", "connections", "dependencies", "updates"] as Told[]).flatMap((what) => {
    if (!index || !says(what, index)) return [];
    const by = listsApps(place, query.trim()) && what !== "dependencies" && what !== "publisher" && !!filter[what]?.length;
    const over = by ? all : view === "table" && listsApps(place, query.trim()) && !(what === "permissions" ? ["permissions", "limit"] : what === "updates" ? ["updates", "channel"] : what === "publisher" ? ["author"] : [what]).every((id) => (columns.off as string[]).includes(id)) ? [...onPage] : [];
    // Info names who the selected one is by, whatever the table shows.
    return [...new Set(what === "publisher" && picked ? [...over, picked] : over)].flatMap((e) => (e.kind === "app" && canSay(what, e.app) ? [{ what, app: e.app }] : []));
  });
  const asking = useRef(wanted);
  asking.current = wanted;
  const wantedKey = wanted.map(({ what, app }) => `${what} ${app.key} ${app.version ?? ""}`).join("\n");
  useEffect(() => {
    let gone = false;
    /** A few at a time: one that isn't here is read from its host. */
    const read = async (again: boolean) => {
      const left = asking.current.filter(({ what, app }) => (again && (what !== "dependencies" || !saidOf(what, app))) || saidOf(what, app) === undefined);
      await Promise.all(Array.from({ length: 6 }, async () => {
        for (let next = left.shift(); next && !gone; next = left.shift()) await askFor(next.what, next.app);
      }));
    };
    void read(false);
    // Alto's Settings, over this page, may have changed them: not what a build is made with, which is read once a version.
    const again = () => void read(true);
    addEventListener("focus", again);
    return () => {
      gone = true;
      removeEventListener("focus", again);
    };
  }, [wantedKey]);
  useEffect(() => {
    let frame = 0;
    // What comes together is drawn once.
    const stop = onSaid(() => void (frame ||= requestAnimationFrame(() => ((frame = 0), setCounted((n) => n + 1)))));
    return () => (stop(), cancelAnimationFrame(frame));
  }, []);
}
