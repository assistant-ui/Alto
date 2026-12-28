// The cloud's check of the sign-in behind each DBAT token (workers/cloud/identity/auth/dbat.ts DbatStore, ShellEntry.dbatMint): the
// kit's checkingSessions, with what the cloud can know of an accounts session.
import { isOldObject } from "../../runtime/runner/runner-reset.ts";
import { checkingSessions, type DbatStoreLike, type MintError } from "./dbat-record.ts";

/**
 * How long a sign-in proved live counts as live for a broker in another site's shell, whose requests carry no sign-in
 * to check (the dashboard Worker's DBAT broker mint). Past it the broker isn't ended: its next token is login_required, and the
 * person's next top-level visit here (the shell's Connect sheet opens /dbat/signin) proves the sign-in again
 * (syncBrokerCookie, dbatSeen), so the same broker goes on. Only a definite answer ends a sign-in.
 */
export const DBAT_SEEN_MS = 24 * 60 * 60 * 1000;

/** One use of a refresh cookie (its family, its secret's hash) or a broker cookie (its hash, the family it starts). */
export type CookieUse = { via: "refresh" | "broker"; hash: string; family: string; next: string; shell: string; ownShell: boolean };
type Used = { ok: true } | { ok: false; error: MintError };

/** A person's DbatStore, as cloudDbatStore needs it. */
export type SeenStore = DbatStoreLike & {
  sidOf(kind: "broker" | "family", key: string): string | null | Promise<string | null>;
  endSession(sid: string): void | Promise<void>;
  seen(sid: string): void | Promise<void>;
  seenAt(sid: string): number | null | Promise<number | null>;
  useOf(current: string | null | undefined, use: CookieUse): Used | Promise<Used>;
  sidHeld(use: CookieUse): string | null | Promise<string | null>;
};

/** Asks accounts whether a sign-in is still good, false being a definite no; `late` runs when a no comes after the wait (accounts-membership.ts). */
export type SignInLive = (sid: string, late: () => void | Promise<void>) => Promise<boolean | undefined>;

/**
 * A person's store with each token checking the sign-in it came from, as the cloud can know it. `current`: in this
 * host's own shell (its broker's requests are same-site, so they carry the sign-in), the sign-in the request definitely
 * has, or null when it definitely has none (accounts refused it, or no sign-in cookies at all): another sign-in or none
 * ends the broker at that token (the kit's checkingSessions), and the dashboard mints nothing when it can't tell
 * (accounts unreachable). In another site's shell (`current` undefined), a sign-in not proved live within DBAT_SEEN_MS
 * is refused (login_required) without ending; one never seen (a broker from before this record) counts as live. There
 * `live` is asked first, once for each token whose cookie is good, and a no ends the sign-in here. A yes proves nothing:
 * accounts answers for its own session, and the sign-in to Alto may be over already.
 */
export function cloudDbatStore(store: SeenStore, current: string | null | undefined, live: SignInLive, now = () => Date.now()): DbatStoreLike {
  const steps = inSteps(store, current, now);
  // The check and the use in one call; in steps while a deploy still has the person's object on the version before.
  const use = async (u: CookieUse, old: () => Used | Promise<Used>): Promise<Used> => {
    try {
      if (current === undefined) {
        const sid = await store.sidHeld(u);
        const end = () => store.endSession(sid!);
        // Ended here, the cookie is refused just below.
        if (sid !== null && (await live(sid, end)) === false) await end();
      }
      return await store.useOf(current, u);
    } catch (e) {
      if (!isOldObject(e)) throw e;
      return old();
    }
  };
  return {
    ...steps,
    useRefresh: (family, hash, next, shell, ownShell) => use({ via: "refresh", family, hash, next, shell, ownShell }, () => steps.useRefresh(family, hash, next, shell, ownShell)),
    useBroker: (hash, family, next, shell, ownShell) => use({ via: "broker", family, hash, next, shell, ownShell }, () => steps.useBroker(hash, family, next, shell, ownShell)),
  };
}

/**
 * The rule itself, the check and then the use, step by step on `store`: on the person's object (DbatStore.useOf), or as calls
 * to one that is still on the version before.
 */
export function inSteps(store: SeenStore, current: string | null | undefined, now = () => Date.now()): DbatStoreLike {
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
