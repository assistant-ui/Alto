import type { AppRef } from "../../runtime/live-workers/hosts";
import type { AppSummary } from "../../apps/records/model";
import type { TrashEntry } from "../../runtime/live-workers/listing";
import type { EndedWhy } from "../../../../cloud/agents/sessions/protocol";
import { SESSION_APP } from "../../agents/sessions/session-client";
import type { CloudTrashed, TrashedSession } from "../listing/cloud-tree";
import { titled } from "../listing/entries";

/** A file in the cloud's Trash, or an agent session (`session`). */
export interface TrashFile {
  key: string;
  app: AppSummary;
  /** Its name as it shows, and as it is (HomeFile). */
  title: string;
  saved?: string;
  deleted: number;
  /** Who can open it again once it is put back (TrashEntry): every list of these says so (alto-ui/files sharesAgain). */
  people: number | undefined;
  link: true | undefined;
  /** Others may have work in it that only they can see (TrashEntry): every question before it is deleted for good says so (alto-ui/files goesForGood). */
  othersWork?: true;
  /** Its app isn't on this device: `app` is a stand-in. Restore and Delete forever need no app. */
  install?: AppRef;
  /** An agent session, by its id: `app` is a stand-in, and its page in Agents shows it. `why`: it ended, though nobody ended it. */
  session?: true;
  why?: EndedWhy;
  /** A session whose agent ran on one of the person's hosts: deleted for good, it leaves their chat app too (alto-ui/files goesForGood). */
  onHost?: true;
}

/** What an app not on this device is called in Trash: the cloud keeps no app names. */
const NOT_HERE = "App not on this device";

export function trashFiles(apps: AppSummary[], trash: Map<string, TrashEntry[]>, elsewhere: CloudTrashed[] = [], sessions: TrashedSession[] = []): TrashFile[] {
  const byId = new Map(apps.map((a) => [a.id, a]));
  const out: TrashFile[] = [];
  for (const [appId, entries] of trash) {
    const app = byId.get(appId);
    if (app) for (const e of entries) out.push({ key: e.id, app, ...titled(e.title, app), deleted: e.deleted, people: e.people, link: e.link, othersWork: e.othersWork });
  }
  for (const e of elsewhere) {
    const app = { id: "", key: e.app.did, bundleId: e.app.did, name: NOT_HERE, size: 0, addedAt: 0 } as AppSummary;
    out.push({ key: e.id, app, ...titled(e.title, app, "Untitled"), deleted: e.deleted, people: e.people, link: e.link, othersWork: e.othersWork, install: e.app });
  }
  for (const s of sessions) {
    const app = { id: "", key: SESSION_APP, bundleId: SESSION_APP, name: "Agent session", icon: "/icons/agents.svg", size: 0, addedAt: 0 } as AppSummary;
    out.push({ key: s.id, app, title: s.name, deleted: s.deleted, people: undefined, link: undefined, session: true, ...(s.why ? { why: s.why } : {}), ...(s.onHost ? { onHost: true as const } : {}) });
  }
  return out.sort((a, b) => b.deleted - a.deleted);
}

/** The cloud Trash as last listed here: opening an app never goes to a file in it. */
let inTrash = new Set<string>();

export const knownTrash = (): ReadonlySet<string> => inTrash;

export function rememberTrash(ids: string[], unread: boolean): void {
  inTrash = new Set(unread ? [...inTrash, ...ids] : ids);
}

export function noteRestored(key: string): void {
  inTrash.delete(key);
}
