// The cloud's check of the sign-in behind each DBAT token (workers/cloud/dbat.ts DbatStore, ShellEntry.dbatMint): the
// kit's checkingSessions, with what the cloud can know of an accounts session.
import { checkingSessions, type DbatStoreLike } from "./dbat-record.ts";

/**
 * How long a sign-in proved live counts as live for a broker in another site's shell, whose requests carry no sign-in
 * to check (workers/dashboard/dbat.ts mint). Past it the broker isn't ended: its next token is login_required, and the
 * person's next top-level visit here (the shell's Connect sheet opens /dbat/signin) proves the sign-in again
 * (syncBrokerCookie, dbatSeen), so the same broker goes on. Only a definite answer ends a sign-in.
 */
export const DBAT_SEEN_MS = 24 * 60 * 60 * 1000;

/** A person's DbatStore, as cloudDbatStore needs it. */
export type SeenStore = DbatStoreLike & {
  sidOf(kind: "broker" | "family", key: string): string | null | Promise<string | null>;
  endSession(sid: string): void | Promise<void>;
  seen(sid: string): void | Promise<void>;
  seenAt(sid: string): number | null | Promise<number | null>;
};

/**
 * A person's store with each token checking the sign-in it came from, as the cloud can know it. `current`: in this
 * host's own shell (its broker's requests are same-site, so they carry the sign-in), the sign-in the request definitely
 * has, or null when it definitely has none (accounts refused it, or no sign-in cookies at all): another sign-in or none
 * ends the broker at that token (the kit's checkingSessions), and the dashboard mints nothing when it can't tell
 * (accounts unreachable). In another site's shell (`current` undefined), a sign-in not proved live within DBAT_SEEN_MS
 * is refused (login_required) without ending; one never seen (a broker from before this record) counts as live.
 */
export function cloudDbatStore(store: SeenStore, current: string | null | undefined, now = () => Date.now()): DbatStoreLike {
  if (current !== undefined)
    return checkingSessions(store, async (sid) => {
      if (current !== sid) return false;
      await store.seen(sid);
      return true;
    });
  const proven = async (kind: "broker" | "family", key: string) => {
    const sid = await store.sidOf(kind, key);
    if (sid === null) return true;
    const at = await store.seenAt(sid);
    return at === null || now() - at < DBAT_SEEN_MS;
  };
  const refused = { ok: false as const, error: "login_required" as const };
  return {
    open: (hash, sid) => store.open(hash, sid),
    close: (hash) => store.close(hash),
    approve: (origin) => store.approve(origin),
    approved: (origin) => store.approved(origin),
    useRefresh: async (family, hash, next, shell, own) => ((await proven("family", family)) ? store.useRefresh(family, hash, next, shell, own) : refused),
    useBroker: async (hash, family, next, shell, own) => ((await proven("broker", hash)) ? store.useBroker(hash, family, next, shell, own) : refused),
  };
}
