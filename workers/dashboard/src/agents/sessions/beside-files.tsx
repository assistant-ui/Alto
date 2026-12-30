import { useEffect, useState } from "react";
import { firstPartyDids } from "../../../app-moves";
import { filesBeside, type BesideFile } from "./session-client";
import { WHOLE } from "../../files/listing/cloud-tree";
import { withoutTryFiles } from "../../files/trying/try-list";
import { loadFileTree } from "../../files/listing/tree";
import { liveWorkerHosts, type HostFile } from "../../runtime/live-workers/hosts";
import { CLOUD, parseLiveWorkerId, type Role } from "../../../../../packages/protocol/src/live-workers";
import { filesOnHost } from "../../runtime/live-workers/saved-hosts";
import { openedInCloud, otherPlaces, inPlace, placeOf } from "./session-pair";
import { fileName } from "../../../../../packages/protocol/src/shown-name";
import { ghostButton } from "../../components/button";
import { agentsHint } from "../../components/looks";
import { ownCloudTree } from "../../files/listing/own-cloud";
import { Name, QuotedName } from "../../components/file-name";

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
  /** On a server this Alto isn't signed in to, or that runs no sessions: only counted. */
  elsewhere: number;
  /** On a server that doesn't answer just now, by its name: only counted. */
  silent: Record<string, number>;
  /** The person's session on the other server that has one of them open already, by its name: it would go with this one. */
  joins?: { id: string; name: string };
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

/** What each one's own server says of the files `root` lists: the person's list there, never the listing one's word. `lists`: by server; null: it didn't answer. */
function read(listed: BesideFile[], root: { app: string; lw: string }, lists: Map<string, HostFile[] | null>, account: string): BesideRead {
  const app = firstPartyDids(root.app);
  const before = allBefore(account)[root.lw] ?? {};
  const r: BesideRead = { files: [], elsewhere: 0, barred: 0, silent: {} };
  for (const l of listed) {
    const place = parseLiveWorkerId(l.id)!.host;
    const own = lists.get(place);
    const file = own?.find((f) => f.id === l.id && app.includes(f.app.did));
    if (!file) {
      if (own) r.barred++;
      else if (own === null) r.silent[place] = (r.silent[place] ?? 0) + 1;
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
 * "unread" when it didn't say. `own`: the person's files on `where`, when they are read already. `paired`: the session has one that goes with it. `shut`: the server of a pair that is another Alto account's: nothing there is offered.
 */
export function useBeside(where: string | undefined, root: { app: string; lw: string } | undefined, own?: HostFile[], again = false, account = "", paired = false, shut?: string): BesideRead | "unread" | undefined {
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
      const named = new Set(listed.map((l) => parseLiveWorkerId(l.id)?.host));
      const lists = new Map<string, HostFile[] | null>();
      // Only servers the person is signed in to here are asked: one the list names is never called for that.
      for (const w of listed.length ? [where, ...(await otherPlaces(where))] : []) if (named.has(placeOf(w)) && placeOf(w) !== shut) lists.set(placeOf(w), w !== where ? await listOn(w).catch(() => null) : (own ?? (await listOn(w))));
      const r = read(listed, { app, lw }, lists, account);
      if (!paired && where) r.joins = await openedInCloud(r.files.map((f) => f.file.id)).catch(() => undefined);
      // The other server didn't answer this time: what it said before stays.
      if (!dead) setGot((was) => (was?.of === key && was.r !== "unread" && Object.keys(r.silent).length > 0 ? was : { of: key, r }));
    };
    const go = () => void load().catch(() => !dead && setGot((was) => (was?.of === key ? was : { of: key, r: "unread" })));
    go();
    const t = again ? setInterval(() => document.visibilityState === "visible" && go(), 60_000) : undefined;
    return () => ((dead = true), clearInterval(t));
  }, [where, app, lw, own, again, account, paired, shut]);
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
  return withoutTryFiles(files);
}

export const nameOf = (f: HostFile) => fileName(f.title) ?? f.name;

/** The ticks: each file by its own name, whose it is, where it lies and what the agent may do there. */
export function BesideTicks({ read, files, where, paired, ticked, onTick }: { read: BesideRead; files: Beside[]; where?: string; paired?: boolean; ticked: ReadonlySet<string>; onTick: (id: string, on: boolean) => void }) {
  const other = files.filter((f) => parseLiveWorkerId(f.file.id)!.host !== placeOf(where));
  const at = other[0] && parseLiveWorkerId(other[0].file.id)!.host;
  const all = files.every((f) => ticked.has(f.file.id));
  const picked = other.some((f) => ticked.has(f.file.id));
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
                <span className="font-medium"><Name>{nameOf(file)}</Name></span>
                <span className="block text-muted-foreground text-ui [overflow-wrap:anywhere]">
                  {owner ? `${owner === "someone else" ? "Someone else's" : `@${owner}'s`}, shared with you` : "Yours"} · {shownAt(file, where)} · {role === "viewer" ? "can view" : "can edit"}
                  {listedAs && <span className="block text-foreground">Listed here as <QuotedName max={80}>{listedAs}</QuotedName>.</span>}
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {read.elsewhere > 0 && <p className={agentsHint}>{read.elsewhere === 1 ? "1 more is" : `${read.elsewhere} more are`} on a server this Alto isn't signed in to, or that runs no agent sessions.</p>}
      {Object.entries(read.silent).map(([place, n]) => (
        <p key={place} className={agentsHint}>{n === 1 ? "1 more is" : `${n} more are`} {inPlace(place)}, which doesn't answer right now.</p>
      ))}
      {picked && at && !paired && (
        <p className={agentsHint}>
          {read.joins ? <>Your session <QuotedName max={80}>{read.joins.name}</QuotedName> in Alto's cloud has {other.length === 1 ? "it" : "one of them"} open already, so it joins this one.</> : `For what is ${inPlace(at)}, Alto starts a session there that goes with this one.`} You see both here as one.
        </p>
      )}
      {read.barred > 0 && <p className={agentsHint}>{read.barred === 1 ? "1 more can't be opened: it isn't" : `${read.barred} more can't be opened: they aren't`} yours or shared with you.</p>}
    </>
  );
}
/** Its address in the cloud, else its server's name; the cloud is named too when the session is elsewhere. */
const shownAt = (file: HostFile, where: string | undefined) => {
  const at = parseLiveWorkerId(file.id)!.host;
  if (at !== CLOUD) return at;
  return [where && "Alto's cloud", file.path && safe(file.path)].filter(Boolean).join(", ") || "Alto's cloud";
};
const safe = (path: string) => {
  try {
    return fileName(decodeURIComponent(path)) ?? "";
  } catch {
    return fileName(path) ?? "";
  }
};
