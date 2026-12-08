// Baseline's notes in an atproto space: a pilot (appos.atproto.spaces in the manifest; 01-spec/10-atproto.md, "Spaces"),
// which does anything only where the host has put Baseline in its spaces pilot. `pnpm app:new` leaves this file and
// the lines marked "pilot:spaces" out of a new app.
//
// Phase 1, all through env.appos.atproto as the person calling:
//   - the file's owner turns it on (turnOn): a memberspace of type SPACE_TYPE in their repo, its ref kept here;
//   - each note added while it is on is written as a record in its author's own repo in that space, and its author's
//     remove deletes it there;
//   - the file's people, as each calls, are written down by their DID, and the owner's next call makes them the space's
//     members: owners and editors write, viewers read.
// The page still reads the notes from SQLite: another member's records need a space credential, which appOS doesn't
// get yet. A call the space refuses (the pilot off, someone without an Atmosphere account) leaves the note as it is.
import type { Note } from "./host";

export const SPACE_TYPE = "com.assistant-ui.appos.baseline.notes";
export const NOTE_COLLECTION = "com.assistant-ui.appos.baseline.note";

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];
/** The part of env.appos.atproto this file uses. */
export interface Atproto {
  whoami(): Promise<{ did: string } | null>;
  fetchHandler(path: string, init?: RequestInit): Promise<Response>;
}
export interface SpaceCaller {
  user: string;
  roles: readonly string[];
}

export class NoteSpace {
  readonly #sql: Sql;
  readonly #atproto: () => Atproto | undefined;

  constructor(sql: Sql, atproto: () => Atproto | undefined) {
    this.#sql = sql;
    this.#atproto = atproto;
    sql(`CREATE TABLE IF NOT EXISTS space (k TEXT PRIMARY KEY, v TEXT NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS space_people (user TEXT PRIMARY KEY, did TEXT NOT NULL, write INTEGER NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS space_notes (note INTEGER PRIMARY KEY, did TEXT NOT NULL, rkey TEXT NOT NULL)`);
  }

  /** The space's ref, once the owner turned it on. */
  get ref(): string | null {
    return (this.#sql(`SELECT v FROM space WHERE k = 'ref'`)[0]?.v as string | undefined) ?? null;
  }

  /** The owner turns it on: a memberspace in their repo. Throws when the space can't be made (the pilot off). */
  async turnOn(caller: SpaceCaller): Promise<string> {
    const had = this.ref;
    if (had) return had;
    const at = this.#need();
    await this.#meet(at, caller);
    const { space } = (await xrpc(at, "com.atproto.space.createSpace", { spaceType: SPACE_TYPE, policy: { $type: "com.atproto.memberspace.policy" } })) as { space: string };
    this.#sql(`INSERT OR REPLACE INTO space (k, v) VALUES ('ref', ?)`, space);
    await this.#syncMembers(at, caller);
    return space;
  }

  /** A note the caller added: into their own repo in the space. Never throws: the note stays in the file either way. */
  async added(note: Note, caller: SpaceCaller): Promise<void> {
    await this.#quietly("add", async (at, space) => {
      const did = await this.#meet(at, caller);
      const out = (await xrpc(at, "com.atproto.space.createRecord", { space, repo: did, collection: NOTE_COLLECTION, record: { $type: NOTE_COLLECTION, text: note.text, createdAt: new Date(note.at).toISOString() } })) as { uri: string };
      this.#sql(`INSERT OR REPLACE INTO space_notes (note, did, rkey) VALUES (?, ?, ?)`, note.id, did, out.uri.split("/").pop());
      await this.#syncMembers(at, caller);
    });
  }

  /** A note removed: its author's record goes too; anyone else's remove leaves the author's record where it is. */
  async removed(id: number, caller: SpaceCaller): Promise<void> {
    await this.#quietly("remove", async (at, space) => {
      const row = this.#sql(`SELECT did, rkey FROM space_notes WHERE note = ?`, id)[0];
      if (!row) return;
      const did = await this.#meet(at, caller);
      if (row.did !== did) return;
      await xrpc(at, "com.atproto.space.deleteRecord", { space, repo: did, collection: NOTE_COLLECTION, rkey: row.rkey });
      this.#sql(`DELETE FROM space_notes WHERE note = ?`, id);
    });
  }

  #need(): Atproto {
    const at = this.#atproto();
    if (!at) throw Object.assign(new Error("This host offers no Atmosphere service."), { code: "not-configured" });
    return at;
  }

  /** The caller's DID, written down with whether they may write, for the members. */
  async #meet(at: Atproto, caller: SpaceCaller): Promise<string> {
    const who = await at.whoami();
    if (!who) throw Object.assign(new Error("Connect your Atmosphere account in appOS Settings first."), { code: "not-connected" });
    const write = caller.roles.includes("owner") || caller.roles.includes("editor") ? 1 : 0;
    this.#sql(`INSERT OR REPLACE INTO space_people (user, did, write) VALUES (?, ?, ?)`, caller.user, who.did, write);
    return who.did;
  }

  /** On the owner's call: everyone written down but the owner becomes a member, once each change. */
  async #syncMembers(at: Atproto, caller: SpaceCaller): Promise<void> {
    const space = this.ref;
    if (!space || !caller.roles.includes("owner")) return;
    const members = this.#sql(`SELECT did, write FROM space_people WHERE user != ? ORDER BY did LIMIT 100`, caller.user).map((r) => ({ did: String(r.did), read: true, write: r.write === 1 }));
    const seen = JSON.stringify(members);
    if (!members.length || this.#sql(`SELECT v FROM space WHERE k = 'members'`)[0]?.v === seen) return;
    await xrpc(at, "com.atproto.memberspace.putMembers", { space, members });
    this.#sql(`INSERT OR REPLACE INTO space (k, v) VALUES ('members', ?)`, seen);
  }

  async #quietly(what: string, work: (at: Atproto, space: string) => Promise<void>): Promise<void> {
    const space = this.ref;
    const at = this.#atproto();
    if (!space || !at) return;
    try {
      await work(at, space);
    } catch (e) {
      console.error("baseline-space", what, (e as { code?: unknown }).code ?? "error", e instanceof Error ? e.message : String(e));
    }
  }
}

/**
 * The Statewire command that turns it on, for the host to spread into its commands: owner only, after the page asked
 * the person (appos.permissions.request("atproto")).
 */
export function spaceCommands(space: NoteSpace, state: { space?: string | null }) {
  return {
    async space(this: { caller: { auth?: string; claims: unknown } }): Promise<{ space: string }> {
      const caller = spaceCaller(this.caller);
      if (!caller.roles.includes("owner")) throw Object.assign(new Error("Only the file's owner turns the space on."), { code: "forbidden" });
      state.space = await space.turnOn(caller);
      return { space: state.space };
    },
  };
}

/** Who a Statewire command comes from, as the space needs them. */
export const spaceCaller = (caller: { auth?: string; claims: unknown }): SpaceCaller => ({ user: caller.auth ?? "", roles: (caller.claims as { roles?: string[] } | undefined)?.roles ?? [] });

/** A procedure on the caller's PDS through appOS: its JSON, or an error with the PDS's or appOS's code. */
async function xrpc(at: Atproto, nsid: string, input: Record<string, unknown>): Promise<unknown> {
  const res = await at.fetchHandler(`/xrpc/${nsid}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
  const out = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (!res.ok) throw Object.assign(new Error(out.message ?? `The PDS answered ${res.status} for ${nsid}.`), { code: out.error ?? "xrpc" });
  return out;
}
