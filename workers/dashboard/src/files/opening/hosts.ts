import { CLOUD, parseLiveWorkerId } from "../../lib/live-workers/model";
import { OPEN_LIVE_FILE } from "../../shell/shell-actions";
import { signedOutOf } from "../../runtime/live-workers/saved-hosts";
import { askHostsAgain, liveWorkerHosts, defaultLiveWorkerHost, type LiveWorkerEntry } from "../../runtime/live-workers/hosts";
import type { InstalledApp } from "../../apps/records/model";
import { backendApp } from "../../runtime/backend/app";
import { liveWorkersByHost, type HostList } from "../../runtime/live-workers/listing";
import { loadAccount } from "../../account/session";
import { getLiveFile, liveFilesOf, updateLiveFile } from "../livefile/records";
import { appsOnHosts } from "../livefile/hosts";
import { askWithout, tellOther, type WithoutQuestion } from "./host-question";
import { firstPartyDids } from "../../../app-moves";
import { DEVICE, hostInSentence } from "../location";
import { liveFileForLiveWorker } from "./open-file";
import { knownTrash } from "../trash/entries";
import { filesUnread } from "../listing/unread";

/** How long an opening app waits for a host before it goes by what this device knows (homeAt), or the person hears of it (goWithout) and can wait on or not. */
const OPEN_WAIT_MS = 2_000;

/**
 * One opening's asking of every host for the app's files. Each is asked once, and what it says stays its answer until the
 * app is open: no later round asks it anew, or can miss what an earlier one found.
 */
interface Asking {
  /** The files by host, as known now: undefined for one that didn't answer, or hasn't OPEN_WAIT_MS after the opening began. */
  lists(): HostList[];
  /** Waits until a host has answered or been given up on since lists() was last read: at once when one has already. False when none has and none is being asked. */
  next(): Promise<boolean>;
  /** Try again: asks those that didn't answer. */
  again(): void;
}

export function askHosts(app: InstalledApp): Asking {
  const answers = new Map<string, LiveWorkerEntry[] | undefined>();
  const waiting = new Map<string, Promise<LiveWorkerEntry[] | undefined>>();
  const late = new Promise<undefined>((done) => setTimeout(done, OPEN_WAIT_MS));
  /** Whether a host answered, or was given up on, since lists() was last read. */
  let unread = false;
  const ask = (lists: HostList[]) => {
    for (const { host, entries } of lists) {
      answers.delete(host);
      waiting.set(
        host,
        entries.then((said) => {
          answers.set(host, said);
          waiting.delete(host);
          unread = true;
          return said;
        }),
      );
    }
  };
  if (!app.remote) ask(liveWorkersByHost(backendApp(app)));
  const hosts = [...waiting.keys()];
  return {
    lists: () => {
      unread = false;
      return hosts.map((host) => ({ host, entries: answers.has(host) ? Promise.resolve(answers.get(host)) : Promise.race([waiting.get(host)!, late]) }));
    },
    next: async () => unread || (waiting.size > 0 && (await Promise.race(waiting.values()), true)),
    again: () => {
      const silent = [...answers].flatMap(([host, said]) => (said ? [] : [host]));
      askHostsAgain();
      ask(liveWorkersByHost(backendApp(app), liveWorkerHosts().filter((h) => silent.includes(h.id))).filter((l) => silent.includes(l.host)));
    },
  };
}

export const hostOf = (liveWorker: string) => parseLiveWorkerId(liveWorker)?.host ?? CLOUD;

/**
 * The app's one home file: the default host's when it has one, without waiting for the others; else the one another host
 * has. In place of a host that doesn't answer, what this device knows: the file here that host last listed as its home
 * file (`liveFile`), and no other. `missing`: with none known, the hosts it may be on; `other`:
 * a home file on another host, while the default one may have the one that counts.
 */
export async function homeAt(app: InstalledApp, hosts: Asking): Promise<{ liveFile: string } | { liveWorker?: string; missing: string[]; other?: string }> {
  const defaultHost = defaultLiveWorkerHost();
  const lists = hosts.lists();
  const homeIn = (entries: LiveWorkerEntry[] | undefined) => entries?.find((e) => e.home)?.id;
  const first = await lists.find((l) => l.host === defaultHost)?.entries;
  const own = homeIn(first);
  if (own) return { liveWorker: own, missing: [] };
  const known = (await liveFilesOf(app.id)).filter((g) => g.home && g.actor && !knownTrash().has(g.actor));
  const knownOn = (hosts: string[]) => known.find((g) => hosts.includes(hostOf(g.actor!)));
  if (!first && knownOn([defaultHost])) return { liveFile: knownOn([defaultHost])!.id };
  const all = await Promise.all(lists.map(async (l) => ({ host: l.host, home: homeIn(await l.entries), missing: !(await l.entries) })));
  const missing = all.filter((l) => l.missing).map((l) => l.host);
  // While the default host may have one this device doesn't know of, another host's counts only when it was opened here.
  const sure = all.find((l) => l.home && (first || known.some((g) => g.actor === l.home)))?.home;
  if (sure) return { liveWorker: sure, missing };
  const kept = knownOn(missing);
  const other = all.find((l) => l.home)?.home;
  return kept ? { liveFile: kept.id } : { missing, ...(other && { other }) };
}

/** The hosts of `missing` that may have a file of the app: not one whose last list here had none, nor one the person went on without before. */
async function mayHold(app: InstalledApp, missing: string[]): Promise<string[]> {
  const [seen, files] = await Promise.all([appsOnHosts(), liveFilesOf(app.id)]);
  const dids = firstPartyDids(app.bundleId);
  return missing.filter((h) => !files.some((g) => g.without?.includes(h)) && (!seen[h] || dids.some((d) => seen[h]!.includes(d))));
}

/** An app with no file on the hosts that answered: the hosts that didn't, and a home file on another host than the default one, which may have the one that counts. */
interface NotFound {
  missing: string[];
  other?: string;
}

/**
 * How an app goes on without the hosts that didn't answer: with a file on `host`, once the person says so where one of
 * them may have its file (`question`). Undefined when there is nowhere to make one.
 */
async function planFor(app: InstalledApp, { missing, other }: NotFound): Promise<{ host: string; question?: WithoutQuestion } | undefined> {
  const usual = defaultLiveWorkerHost();
  if (!missing.length) return { host: usual };
  const host = other ? hostOf(other) : [usual, CLOUD].find((h) => !missing.includes(h));
  if (!host) return undefined;
  const may = await mayHold(app, missing);
  // The hosts to ask about: those that may have its file; all of them where a new one would go to another host than the person's own choice.
  const asked = may.length || other || host === usual ? may : missing;
  if (!asked.length) return { host };
  const here = !other && host === CLOUD && (await loadAccount()).status !== "signed-in";
  const place = hostInSentence(here ? DEVICE : host);
  return { host, question: { missing: asked, signedOut: asked.filter(signedOutOf), without: other ? `Open the one on ${place}` : `New file on ${place}`, ...(other && { there: place }) } };
}

/**
 * What an app with no file on the hosts that answered does. `find`: what is known now, undefined once its file is found.
 * One question at most for an opening: it stays up while hosts are asked, says what is known now, and goes once there is
 * nothing to ask (host-question.ts). Answers how the app goes on, "found", or undefined on a no; throws when nothing can
 * be done without a host that doesn't answer.
 */
export async function goWithout(app: InstalledApp, hosts: Asking, find: () => Promise<NotFound | undefined>): Promise<({ host: string } & NotFound) | "found" | undefined> {
  let now = await find();
  let plan = now && (await planFor(app, now));
  while (now && !plan) {
    // Nowhere to make a file yet: they may only be slow.
    if (!(await hosts.next())) throw filesUnread(now.missing);
    now = await find();
    plan = now && (await planFor(app, now));
  }
  if (plan?.question) {
    const go = await askWithout({
      app,
      question: plan.question,
      look: async (again) => {
        if (again) hosts.again();
        if (!(await hosts.next())) return "silent";
        const next = await find();
        const then = next && (await planFor(app, next));
        // Both at once: an answer from the person goes by what the question said.
        now = next;
        plan = then ?? plan;
        return next && plan?.question;
      },
    });
    if (!go) return undefined;
  }
  return now && plan ? { host: plan.host, ...now } : "found";
}

/** The app goes on with the file `id` while `missing` didn't answer: remembered, so that they are asked once back (sayOther). */
export async function wentWithout(id: string, missing: string[]): Promise<void> {
  const before = (await getLiveFile(id))?.without ?? [];
  if (missing.length) await updateLiveFile(id, { without: [...new Set([...before, ...missing])] });
}

const looking = new Set<string>();
/**
 * A host the app went on without is back: when it has a file of the app too, the person hears which one the app opens
 * (`opened`) and can open the other.
 */
export async function sayOther(app: InstalledApp, opened: string): Promise<void> {
  if (looking.has(app.id)) return;
  looking.add(app.id);
  try {
    for (const g of await liveFilesOf(app.id)) {
      for (const host of g.without ?? []) {
        const list = await liveWorkersByHost(backendApp(app), liveWorkerHosts().filter((h) => h.id === host)).find((l) => l.host === host)?.entries;
        if (!list) continue;
        const there = (list.find((e) => e.home) ?? (app.home ? undefined : list[0]))?.id;
        const now = await getLiveFile(opened);
        if (there && there !== g.actor && now) {
          const other = now.actor === there ? g.actor : there;
          const at = (actor: string | undefined) => hostInSentence(actor ? hostOf(actor) : DEVICE);
          if (await tellOther({ app, opens: at(now.actor), other: at(other) })) {
            const id = other ? await liveFileForLiveWorker(app, other) : g.id;
            window.dispatchEvent(new CustomEvent(OPEN_LIVE_FILE, { detail: id }));
          }
        }
        await updateLiveFile(g.id, { without: (await getLiveFile(g.id))?.without?.filter((h) => h !== host) });
      }
    }
  } finally {
    looking.delete(app.id);
  }
}
