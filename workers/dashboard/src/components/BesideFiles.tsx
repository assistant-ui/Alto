import { useEffect, useState } from "react";
import { firstPartyDids } from "../../app-moves";
import { filesBeside, type BesideFile } from "../lib/agent-sessions";
import { ownCloudTree, WHOLE } from "../lib/cloud";
import { loadFileTree } from "../lib/files";
import { liveWorkerHosts, type HostFile } from "../lib/live-workers/hosts";
import { parseLiveWorkerId, type Role } from "../lib/live-workers/model";
import { filesOnHost } from "../lib/live-workers/saved-hosts";
import { fileName } from "../lib/shown-name";
import { ghostButton } from "./Button";
import { agentsHint } from "./looks";

/** A file another one lists (a workspace's board), as its own host names it to the person. Only what they tick is opened. */
export interface Beside {
  file: HostFile;
  /** Whose it is, when that isn't the person. */
  owner?: string;
  /** What the list calls it, when that isn't its name: a list may be written by others. */
  listedAs?: string;
  /** At most this, whatever the person's own role is or becomes. */
  role: Exclude<Role, "owner">;
  /** Ticked in advance: the person opened it with that file before. */
  known: boolean;
}
export interface BesideRead {
  files: Beside[];
  /** On another server than the session: only counted. */
  elsewhere: number;
  /** Not theirs, not shared with them, or another app's: only counted, as what the list calls it proves nothing. */
  barred: number;
}

/** What the person opened with a file before, by its id, in this browser and account: ticked in advance the next time, while its owner and the name it is listed by are the same. */
const kept = (account: string) => `alto-opened-with:${account}`;
type Before = Record<string, Record<string, string>>;
const allBefore = (account: string): Before => {
  try {
    const all = JSON.parse(localStorage.getItem(kept(account)) ?? "{}") as unknown;
    return all && typeof all === "object" ? (all as Before) : {};
  } catch {
    return {};
  }
};
const markOf = (b: Pick<Beside, "owner" | "listedAs">) => JSON.stringify([b.owner ?? "", b.listedAs ?? ""]);
/** Of `offered`, the ones in `opened` are ticked next time; one left out is not, also when it was before. */
export function rememberBeside(account: string, root: string, offered: Beside[], opened: string[]): void {
  try {
    const all = allBefore(account);
    const its = { ...all[root] };
    for (const b of offered) {
      if (opened.includes(b.file.id)) its[b.file.id] = markOf(b);
      else delete its[b.file.id];
    }
    localStorage.setItem(kept(account), JSON.stringify({ ...all, [root]: its }));
  } catch {
    // Ticked by hand again.
  }
}

/** What the session's host says of each file `root` lists: the person's own list there, never the listing one's word. */
function read(listed: BesideFile[], root: { app: string; lw: string }, own: HostFile[], account: string): BesideRead {
  const app = firstPartyDids(root.app);
  const here = parseLiveWorkerId(root.lw)?.host;
  const before = allBefore(account)[root.lw] ?? {};
  const r: BesideRead = { files: [], elsewhere: 0, barred: 0 };
  for (const l of listed) {
    const file = own.find((f) => f.id === l.id && app.includes(f.app.did));
    if (!file) {
      if (parseLiveWorkerId(l.id)?.host === here) r.barred++;
      else r.elsewhere++;
      continue;
    }
    // Its app sends by the name it lists (a board's prefix): said whenever that isn't the file's own.
    const listedAs = !l.name || l.name.toLowerCase() === nameOf(file).toLowerCase() ? undefined : l.name;
    const owner = file.role === "owner" ? undefined : (/^\/([^/]+)\//.exec(file.path ?? "")?.[1] ?? "someone else");
    const shown = { ...(owner && { owner }), ...(listedAs && { listedAs }) };
    r.files.push({ file, ...shown, role: file.role === "viewer" ? "viewer" : "editor", known: before[l.id] === markOf(shown) });
  }
  return r;
}

/**
 * The files `root` lists beside itself, read again a minute apart while `again`; undefined while they are read,
 * "unread" when it didn't say. `own`: the person's files there, when they are read already.
 */
export function useBeside(where: string | undefined, root: { app: string; lw: string } | undefined, own?: HostFile[], again = false, account = ""): BesideRead | "unread" | undefined {
  const [got, setGot] = useState<{ of: string; r: BesideRead | "unread" }>();
  const app = root?.app;
  const lw = root?.lw;
  /** What was read is of this file and account alone. */
  const key = `${account} ${lw}`;
  useEffect(() => {
    if (!app || !lw) return;
    let dead = false;
    const load = async () => {
      const listed = await filesBeside(where, { app, lw });
      const files = !listed.length ? [] : (own ?? (await listOn(where)));
      if (!dead) setGot({ of: key, r: read(listed, { app, lw }, files, account) });
    };
    const go = () => void load().catch(() => !dead && setGot((was) => (was?.of === key ? was : { of: key, r: "unread" })));
    go();
    const t = again ? setInterval(() => document.visibilityState === "visible" && go(), 60_000) : undefined;
    return () => ((dead = true), clearInterval(t));
  }, [where, app, lw, own, again, account]);
  return got && got.of === key ? got.r : undefined;
}

/** A host's files by the names Alto shows them by here: the host itself keeps none. Nothing of the cloud's is asked for (no keys). */
export async function namedFilesOn(host: string): Promise<HostFile[]> {
  const [files, here] = await Promise.all([filesOnHost(host), loadFileTree(liveWorkerHosts().filter((h) => h.id === host), []).catch(() => undefined)]);
  return files.map((f) => {
    const known = here?.files.find((x) => x.liveWorker === f.id);
    return known ? { ...f, title: known.title, app: { ...f.app, name: known.app.name } } : f;
  });
}

/** The person's files on a session's server. Throws when they can't be read: an empty list would say there are none. */
async function listOn(where: string | undefined): Promise<HostFile[]> {
  if (where) return namedFilesOn(where);
  const { files, unread } = await ownCloudTree(WHOLE);
  if (unread) throw new Error("Can't reach your files right now.");
  return files;
}

export const nameOf = (f: HostFile) => fileName(f.title) ?? f.name;

/** The ticks: each file by its own name, whose it is, where it lies and what the agent may do there. */
export function BesideTicks({ read, files, where, ticked, onTick }: { read: BesideRead; files: Beside[]; where?: string; ticked: ReadonlySet<string>; onTick: (id: string, on: boolean) => void }) {
  const place = where ?? "Alto's cloud";
  const all = files.every((f) => ticked.has(f.file.id));
  return (
    <>
      {files.length > 1 && (
        <button type="button" className={ghostButton} onClick={() => files.forEach((f) => onTick(f.file.id, !all))}>
          {all ? "Select none" : "Select all"}
        </button>
      )}
      <ul className="m-0 p-0 list-none">
        {files.map(({ file, owner, listedAs, role }) => (
          <li key={file.id}>
            <label className="flex items-start gap-2 py-1.5 px-0 cursor-pointer">
              <input type="checkbox" className="flex-none! mt-1 mx-0 mb-0 accent-foreground" checked={ticked.has(file.id)} onChange={(e) => onTick(file.id, e.target.checked)} />
              <span className="min-w-0">
                <span className="font-medium">{nameOf(file)}</span>
                <span className="block text-muted-foreground text-ui [overflow-wrap:anywhere]">
                  {owner ? `${owner === "someone else" ? "Someone else's" : `@${owner}'s`}, shared with you` : "Yours"} · {file.path && !where ? safe(file.path) : place} · {role === "viewer" ? "can view" : "can edit"}
                  {listedAs && <span className="block text-foreground">Listed here as “{listedAs}”.</span>}
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {read.elsewhere > 0 && <p className={agentsHint}>{read.elsewhere === 1 ? "1 more is" : `${read.elsewhere} more are`} on another server than this session, so {read.elsewhere === 1 ? "it" : "they"} can't be opened here.</p>}
      {read.barred > 0 && <p className={agentsHint}>{read.barred === 1 ? "1 more can't be opened: it isn't" : `${read.barred} more can't be opened: they aren't`} yours or shared with you.</p>}
    </>
  );
}
const safe = (path: string) => {
  try {
    return fileName(decodeURIComponent(path)) ?? "";
  } catch {
    return fileName(path) ?? "";
  }
};
