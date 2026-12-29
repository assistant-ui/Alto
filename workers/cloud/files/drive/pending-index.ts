import type { DurableObject } from "cloudflare:workers";

/**
 * What the app's index holds of a file beside people's roles, and only the file changes: whether it is open to the web,
 * until when a link works, its room, whether it is in Trash and others have work in it there, and whose it is once that changed (hand-over.ts). (Its size and when it changed are sent again as it is used.)
 */
type Fact = "web" | "links" | "room" | "trash" | "work" | "owner";
/** One thing the index holds of a file: a fact, or one person's role. */
export type Entry = Fact | { user: string };
/** "unindexed": what the app's index may not have yet, how often sending it failed, and when it is sent next (AppRunner #index). `title`: the file's as it went to Trash. */
interface Unindexed {
  users: string[];
  facts?: Fact[];
  title?: string | null;
  tries: number;
  at: number;
}
/** The wait before that is sent again: this, four times as long after each try, INDEX_WAIT_MAX_MS at most. Longer than one send is waited for (AppRunner INDEX_SEND_MS), so a late answer can still spare the next. */
const INDEX_WAIT_MS = 20_000;
const INDEX_WAIT_MAX_MS = 6 * 3600_000;

/** The runner's synchronous store changes when the file is deleted. Resolve it again after every await. */
export function pendingIndex(storage: () => DurableObject["ctx"]["storage"]["kv"]) {
  const read = () => storage().get<Unindexed>("unindexed");
  let revision = 0;
  // A send started before the next change to the same entry cannot acknowledge that change.
  const changed = new Map<string, number>();
  const key = (what: Entry) => typeof what === "string" ? what : "user:" + what.user;

  function add(what: Entry | Entry[], title?: string | null): number {
    const was = read();
    const users = new Set(was?.users);
    const facts = new Set(was?.facts);
    const entries = Array.isArray(what) ? what : [what];
    for (const entry of entries) {
      if (typeof entry === "string") facts.add(entry);
      else users.add(entry.user);
    }
    const at = Math.min(was?.at ?? Infinity, Date.now() + INDEX_WAIT_MS);
    storage().put("unindexed", { users: [...users], facts: [...facts], title: title === undefined ? was?.title : title, tries: 0, at } satisfies Unindexed);
    revision++;
    for (const entry of entries) changed.set(key(entry), revision);
    return at;
  }

  const has = (what: Entry) => (typeof what === "string" ? read()?.facts?.includes(what) : read()?.users.includes(what.user)) === true;

  /** The last send of each entry that is under way or waits for the one before it. */
  const sending = new Map<string, Promise<void>>();
  /** One send of an entry at a time: an older one that came after a newer one would undo it. So once an entry is out of the store, nothing this run of the file sent about it is on its way; what a run before a restart sent still may be. */
  async function send(what: Entry, deliver: () => Promise<void>) {
    const id = key(what);
    const before = sending.get(id);
    const run = (async () => {
      await before?.catch(() => {});
      // The one before it sent it as it is now.
      if (!before || has(what)) await sendNow(what, deliver);
    })();
    sending.set(id, run);
    try {
      await run;
    } finally {
      if (sending.get(id) === run) sending.delete(id);
    }
  }

  async function sendNow(what: Entry, deliver: () => Promise<void>) {
    const id = key(what);
    const version = changed.get(id);
    await deliver();
    if (version !== changed.get(id)) return;
    changed.delete(id);
    const left = read();
    if (!left) return;
    const users = typeof what === "string" ? left.users : left.users.filter((u) => u !== what.user);
    const facts = left.facts?.filter((f) => f !== what) ?? [];
    if (users.length || facts.length) storage().put("unindexed", { ...left, users, facts } satisfies Unindexed);
    else storage().delete("unindexed");
  }

  async function retry(send: (entries: Entry[]) => Promise<unknown>) {
    const owed = read();
    if (!owed || Date.now() < owed.at) return;
    const started = revision;
    await send([...owed.users.map((user) => ({ user })), ...(owed.facts ?? [])]);
    if (!storage().get("meta")) return;
    const left = read();
    if (!left) return;
    // An entry queued during this send keeps the short first wait.
    const tries = started === revision ? left.tries + 1 : 0;
    const at = Date.now() + Math.min(INDEX_WAIT_MS * 4 ** tries, INDEX_WAIT_MAX_MS);
    storage().put("unindexed", { ...left, tries, at } satisfies Unindexed);
  }

  return { read, add, send, retry };
}
