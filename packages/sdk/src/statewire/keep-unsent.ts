// unstable_keepUnsent, of the page's half of @alto-os/sdk/statewire, for Alto's own apps alone, which import this file (no entry of the package has it): what a page sent to its file
// and got no answer for is kept in this browser, and the next page of the same person that opens the file sends it, each
// command once, under its own number. So a tab closed while it says "Disconnected" loses nothing for a day.
//
//   useStatewire({ transport: cloudTransport(file), storage: { session: unstable_keepUnsent(file) } })
//
// It is Statewire's own durable session (statewire/storage), which keeps the page's id at the file and its unanswered
// commands at every change of them, not only as the page goes. What Alto adds is where it is kept and for whom:
//   - in the app's own storage, under the name of what is a person's alone (packages/ui/src/storage/kept-names.ts KEPT,
//     OWN and UNSENT_COMMANDS), with who they are to the app by its token. Nobody else's page reads it; as they sign out
//     it goes, from an open app here and from a closed one by Alto's erase page. Before that Alto asks them, where the
//     page told the shell that the app keeps something (alto:keeps-unsent); and as somebody else opens the app, what is
//     left of others goes;
//   - for UNSENT_MS since the page last wrote it. With nobody signed in nothing is kept, nor on a host that hands out no
//     token, nor by a page that got none as it started although it asked three more times (7 s, while the host
//     couldn't tell or was still loading: dbatToken's `temporary`): the connection needs the token too;
//   - only one page holds each place at a time (Web Locks), as a file's host knows a page by its id: a second tab on the same
//     file gets a place of its own, and a place whose page is gone is taken by the next that opens the file;
//   - a page only shown inside another (a card in Library) takes no place: it could send nothing;
//   - where storage is full or blocked it stays in the page, as without this.
// The file's host lets a page's id be used by the person it belongs to alone, and runs no number twice (statewire.ts).
import { StatewireClient, type Statewire } from "statewire";
import { KeyValueSessionStorage } from "statewire/storage";
import { shownInside } from "../../../ui/src/files/here.ts";
import { KEPT, OWN, UNSENT_COMMANDS, UNSENT_MS } from "../../../ui/src/storage/kept-names.ts";
import { followSignOut, heldFrom, signedOutSince } from "../../../ui/src/storage/signed-out.ts";
import { dbatToken, shellIsHome } from "../page/backend-direct.ts";
import { getHello } from "../page/hello.ts";
import { CloudError } from "../page/cloud-error.ts";
import { type LiveWorker } from "../page/live-workers.ts";
import { tellKeepsUnsent } from "../page/keeps-unsent.ts";
import { fromShell } from "../page/shell-ask.ts";
import { cloudTransport } from "./cloud-transport.ts";

/** The pages of one person that each keep theirs for one file. One more keeps it in the page only. */
const PLACES = 4;
/** How long after a token that the host couldn't give for a moment the next is asked for, each time. After the last, nothing is kept by this page. */
const AGAIN_MS = [1000, 2000, 4000];

/**
 * Who the person is to the app at the host of `path`: their host and their id there. Undefined where no token says so:
 * nobody is signed in, the host wants the person first, or it hands out none (a host whose own page is the shell). The
 * connection says that itself. Nothing is waited for then.
 */
async function person(path: string, tried = 0): Promise<string | undefined> {
  try {
    if (await shellIsHome(await getHello(), path)) return undefined;
    const { token } = await dbatToken();
    const { iss, sub } = JSON.parse(atob(token.split(".")[1]!.replaceAll("-", "+").replaceAll("_", "/"))) as { iss: string; sub: string };
    return `${iss} ${sub}`;
  } catch (e) {
    if (!(e instanceof CloudError && e.temporary) || tried >= AGAIN_MS.length) return undefined;
    await new Promise((done) => setTimeout(done, AGAIN_MS[tried]));
    return person(path, tried + 1);
  }
}

/** The names of what is kept here, of anybody. */
const keys = () => Object.keys(localStorage).filter((key) => key.startsWith(KEPT + OWN) && key.includes(` ${UNSENT_COMMANDS}`));

/** When what is under `key` was written, 0 where it can't be read, and whether the file still has to answer any of it. */
function keptAt(key: string): { at: number; waits: boolean } {
  try {
    const kept = JSON.parse(localStorage.getItem(key) ?? "null") as { at?: number; waits?: number } | null;
    // A build from before the count says nothing of it.
    return { at: kept?.at ?? 0, waits: !!kept && kept.waits !== 0 };
  } catch {
    return { at: 0, waits: false };
  }
}

/** Whether this page holds `name` from now on: no other page of the app does then, until this one is gone. */
const hold = (name: string) =>
  new Promise<boolean>((got) => {
    navigator.locks.request(name, { ifAvailable: true }, (lock) => (got(!!lock), lock ? new Promise<void>(() => {}) : undefined)).catch(() => got(false));
  });

/** Where this page keeps what the file hasn't answered; undefined: in the page only. */
async function place(liveWorker: LiveWorker, replay: (key: string) => Promise<void>): Promise<string | undefined> {
  if (typeof navigator === "undefined" || !navigator.locks) return undefined;
  // One only shown inside another reads the file, whoever looks at it: what it took over would be refused.
  if (shownInside()) return undefined;
  const who = await person(liveWorker.path);
  if (!who || left || signedOutSince()) return undefined;
  const [host] = who.split(" ");
  // Thrown on where storage is blocked: in the page only.
  for (const key of keys()) {
    // Somebody else's, of the same host: they signed out without Alto reaching this app. And what is older than a day.
    const theirs = key.startsWith(`${KEPT}${OWN}${host} `) && !key.startsWith(`${KEPT}${OWN}${who} `);
    if (theirs || !(Date.now() - keptAt(key).at < UNSENT_MS)) localStorage.removeItem(key);
  }
  // Take one place for this page. Each other waiting place needs its own client id and command numbers.
  let mine: string | undefined;
  for (const waits of [true, false]) {
    for (let i = 0; i < PLACES; i++) {
      const key = `${KEPT}${OWN}${who} ${UNSENT_COMMANDS}${liveWorker.id}:${i}`;
      if (keptAt(key).waits !== waits) continue;
      if (mine) {
        void navigator.locks.request(key, { ifAvailable: true }, (lock) => {
          if (lock && !left && !signedOutSince() && keptAt(key).waits) return replay(key);
        }).catch(() => {});
      } else if (await hold(key)) {
        if (!waits) return key;
        mine = key;
      }
    }
    if (mine) return mine;
  }
  return undefined;
}

/** The person signed out: nothing more is kept by this page, whoever comes next. */
let left = false;
const leaving = new Set<() => void>();
let listens = false;
function listen() {
  if (listens || typeof window === "undefined") return;
  listens = true;
  followSignOut();
  addEventListener("message", (e: MessageEvent<{ type?: unknown } | null>) => {
    if (!fromShell(e) || e.data?.type !== "alto:signing-out") return;
    left = true;
    for (const leave of leaving) leave();
    try {
      for (const key of keys()) localStorage.removeItem(key);
    } catch {
      // Storage is blocked: nothing was kept.
    }
  });
}

type Backend = KeyValueSessionStorage.Backend;

/** The parameters of two commands of one method, one right after the other, as one that does what both do; undefined where none can. */
export type Join = (first: any[], then: any[]) => unknown[] | undefined;

/** The `localMeta` of a person's command that a page before this one kept. One the page itself made has none. */
export const KEPT_COMMAND = "kept";
const own = ({ localMeta }: { localMeta?: unknown }) => localMeta === undefined || localMeta === KEPT_COMMAND;
/** The method of a command kept without what it was: no file has it. */
const NOTHING = "nothing";
/**
 * Statewire's record as the next page gets it: the person's commands, marked KEPT_COMMAND. Of those that say in `localMeta`
 * whose they are, it doesn't have what they do: an assistant's, whose run ends with the page, and a move's, which goes on by
 * itself (alto-ui/move-in). One with a number keeps that, as a file takes a page's numbers without a gap or not at all.
 * One that was never sent has none yet: `join` may put it into the one before.
 */
function toKeep(value: string, join?: Join): string {
  type Kept = { localMeta?: unknown; method: string; params: unknown[] };
  const record = JSON.parse(value) as { lanes: Record<string, { commands: Kept[]; outbox?: Kept[]; inbox?: Kept[] }> };
  const mark = (one: Kept) => ({ ...one, localMeta: KEPT_COMMAND });
  for (const lane of Object.values(record.lanes)) {
    lane.commands = lane.commands.map((one) => (own(one) ? mark(one) : { ...one, method: NOTHING, params: [] }));
    lane.inbox = lane.inbox?.filter(own).map(mark);
    lane.outbox = lane.outbox?.filter(own).reduce<Kept[]>((all, one) => {
      const last = all.at(-1);
      const params = last?.method === one.method ? join?.(last.params, one.params) : undefined;
      if (params) all.pop();
      all.push(mark(params ? { ...one, params } : one));
      return all;
    }, []);
  }
  return JSON.stringify(record);
}

/**
 * How many commands Statewire's record `value` holds that the file hasn't answered, with the refusals no page has been
 * told of yet: what Alto names to the person before they sign out (the erase page's unsentOf). One where it can't be read.
 * A temporary client stays through all answers: even a successful result may say some words weren't saved.
 */
function waiting(value: string, allAnswers = false): number {
  try {
    const { lanes } = JSON.parse(value) as { lanes: Record<string, { commands: { localMeta?: unknown }[]; outbox?: unknown[]; inbox?: { failure?: unknown }[] }> };
    return Object.values(lanes).reduce((n, lane) => n + lane.commands.filter(own).length + (lane.outbox?.length ?? 0) + (lane.inbox?.filter((told) => allAnswers || told.failure).length ?? 0), 0);
  } catch {
    return 1;
  }
}

function backendOf(take: () => Promise<string | undefined>, join?: Join, done?: () => void): Backend {
  /** What the page has of it: storage may not. Undefined until it is read. */
  let here: string | null | undefined;
  let key: string | undefined;
  // Some pages prepare this storage but never mount it. Only a reader starts replay.
  let placing: Promise<void> | undefined;
  const placed = () =>
    (placing ??= take().then(
      (at) => void (key = left ? undefined : at),
      () => {},
    ));
  const leave = () => {
    key = undefined;
    if (leaving.delete(leave)) done?.();
  };
  leaving.add(leave);
  const drop = () => {
    try {
      if (key) localStorage.removeItem(key);
    } catch {
      // Storage is blocked.
    }
  };
  return {
    async getItem() {
      await placed();
      if (here !== undefined) return here;
      try {
        here = (key && (JSON.parse(localStorage.getItem(key) ?? "null") as { value?: string } | null)?.value) || null;
        // Marked here too: a build before the marks may have kept it.
        if (here) here = toKeep(here, join);
      } catch {
        here = null;
      }
      // Said again by the page that takes it over: the shell may be another than the one that heard it first.
      if (here && waiting(here)) tellKeepsUnsent();
      if (done && (!here || !waiting(here, true))) leave();
      return here;
    },
    async setItem(_, value) {
      await placed();
      here = value;
      if (!key) return;
      if (signedOutSince()) return leave();
      try {
        const keeps = toKeep(value, join);
        const waits = waiting(keeps);
        if (waits) tellKeepsUnsent();
        localStorage.setItem(key, JSON.stringify({ at: Date.now(), from: heldFrom(), waits, value: keeps }));
      } catch {
        // Full or blocked: an older copy would lack what was sent since, so none stays.
        drop();
      }
      if (done && !waiting(value, true)) leave();
    },
    async removeItem() {
      await placed();
      here = null;
      drop();
      if (done) leave();
    },
  };
}

const backends = new Map<string, Backend>();
/** A command kept by a build of the app whose protocol the page no longer speaks isn't sent: what was kept goes. */
const unsendable = () => null;

/**
 * Experimental: it may change or go at any time. `storage.session` of `useStatewire` for a file's page: what the page
 * sent and the file didn't answer (the tab was closed while disconnected) is kept in this browser for a day, and sent
 * when the same person opens the file again, each command once. Off unless an app passes it. Only for a file whose
 * commands say what they saw, so the file can tell that somebody changed the same thing meanwhile: it then merges, or
 * refuses, and `onCommandChange` hears a kept command's end (`status: "settled"`, with `failure` where it was refused)
 * in the page that sent it again, which can hand the person their words back. A kept
 * command has KEPT_COMMAND as its `localMeta` there, the page's own none. Pass `answered` for updates from the other
 * closed tabs, each under its own storage key. Needs statewire 0.38.7 or newer.
 */
export function unstable_keepUnsent<C extends Statewire.Commands>(liveWorker: LiveWorker, join?: Join, answered?: (command: Statewire.CommandUpdate<C>, place: string) => void) {
  listen();
  let backend = backends.get(liveWorker.path);
  const session = (backend: Backend) => KeyValueSessionStorage({ backend, key: liveWorker.id, principal: "own", migrate: unsendable });
  if (!backend) {
    const replay = (key: string) =>
      new Promise<void>((resolve) => {
        const extra = backendOf(async () => key, join, () => {
          client.dispose();
          resolve();
        });
        const client = new StatewireClient<unknown, C>({
          transport: cloudTransport<unknown, C>(liveWorker),
          storage: { session: session(extra) },
          onCommandChange: (command) => answered?.(command, key),
        });
      });
    backend = backendOf(() => place(liveWorker, replay), join);
    backends.set(liveWorker.path, backend);
  }
  return session(backend);
}
