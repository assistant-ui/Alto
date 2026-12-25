// The app that holds one of the person's roles (roles.ts), as the shell needs it at once and everywhere: the one they picked
// in Settings, or the one that comes with Alto (`own`, public-apps.ts), which a press adds. The assistant (assistant.ts) and
// the store (store-role.ts) are each one of these.
import { useSyncExternalStore } from "react";
import { copyOf } from "../../app-moves";
import { getApp, listApps, onAppsChanged, type AppSummary, type InstalledApp } from "./apps";
import { catalogEntry, storeApp } from "./catalog";
import { loadAccount, onAccount } from "./cloud";
import { appNamed, committedMoves } from "./did-moves";
import type { BROWSE_ENTRY } from "./public-apps";
import { canHoldRole, type RoleName } from "./roles";
import { loadRoles, onRolesChanged, setRoleHolder } from "./roles-account";
import { shownName } from "./shown-name";

export interface Holder {
  /** Its app's DID, and the app itself: none for Alto's own where it isn't here yet (addOwn). */
  did: string;
  app?: AppSummary;
  /** Its name, as Alto's own lines say it. */
  name: string;
  /** The one that comes with Alto, for a person who picked none. */
  own?: true;
}

/** The app the person picked themselves; undefined for the one that comes with Alto, and for none. */
export const pickedApp = (holder: Holder | null | undefined): AppSummary | undefined => (holder?.own ? undefined : holder?.app);

/** The longest wait for the account to say who holds the role now: past it, what this page last read counts. */
const ASK_MS = 3000;

/** `entry`: the one that comes with Alto, undefined while it is switched off. `guests`: someone signed out has it too. */
export function roleHolder(role: RoleName, entry: () => typeof BROWSE_ENTRY | undefined, { guests = true }: { guests?: boolean } = {}) {
  /** Who is signed in, null for no one; the holder's DID as their account has it, null for none; the apps here. Undefined: not read yet. */
  let user: string | null | undefined;
  let holder: string | null | undefined;
  let apps: AppSummary[] | undefined;
  /** The committed moves, read only for a holder no app here is named by. */
  let moves: Awaited<ReturnType<typeof committedMoves>> | undefined;
  let current: Holder | null | undefined;
  const listeners = new Set<() => void>();

  /** Who it is now: undefined until the account and the apps say, null for what the shell has itself. */
  function who(): Holder | null | undefined {
    const own = guests || user ? entry() : undefined;
    if (holder === undefined || ((holder || own) && !apps)) return undefined;
    // The account has the DID the app was picked under, here or on another device.
    const picked = holder ? appNamed(apps!.filter((a) => canHoldRole(role, a)), holder, moves) : undefined;
    if (picked) return { did: picked.bundleId, app: picked, name: shownName(picked.name, picked.bundleId) };
    if (!own) return null;
    const app = copyOf(apps!, own.id);
    return { did: app?.bundleId ?? own.id, app, name: own.name, own: true };
  }

  function settle() {
    const next = who();
    if (next === current || (next && current && next.did === current.did && next.app === current.app && next.own === current.own)) return;
    current = next;
    for (const fn of listeners) fn();
  }

  const readApps = () =>
    void listApps().then((list) => {
      apps = list;
      settle();
    });

  /** Reads the holder; `again` from the account, not as this page read it before. A read that fails keeps what was read, or is none. */
  async function readHolder(again = false): Promise<void> {
    const account = await loadAccount();
    if (!(account.status === "unavailable" && account.unreachable)) {
      const now = account.status === "signed-in" ? account.user.id : null;
      if (now !== user) {
        // Someone else's roles were read before.
        again ||= user !== undefined;
        user = now;
        holder = now ? undefined : null;
        settle();
      }
      if (!now) return;
    }
    const asked = user;
    const roles = await loadRoles(again);
    if (asked !== user) return;
    holder = roles ? (roles.holders[role] ?? null) : (holder ?? null);
    settle();
    // It may be an app here that hasn't followed its move yet, picked on a device where it has.
    if (holder && !appNamed(apps ?? (await listApps()), holder, moves)) {
      moves = await committedMoves().catch(() => moves);
      settle();
    }
  }

  let started = false;
  function start() {
    if (started) return;
    started = true;
    readApps();
    void readHolder();
    onAppsChanged(readApps);
    onRolesChanged(() => void readHolder());
    onAccount(() => void readHolder());
    // Another device may have picked another since.
    document.addEventListener("visibilitychange", () => {
      if (current && document.visibilityState === "visible") void readHolder(true);
    });
  }

  function subscribe(fn: () => void) {
    listeners.add(fn);
    start();
    return () => void listeners.delete(fn);
  }
  const now = () => current;

  return {
    now,
    subscribe,
    use: (): Holder | null | undefined => useSyncExternalStore(subscribe, now),
    async is(did: string, ask: boolean): Promise<boolean> {
      if (current === undefined)
        await new Promise<void>((resolve) => {
          const off = subscribe(() => current !== undefined && (off(), resolve()));
          if (current !== undefined) (off(), resolve());
        });
      if (ask && current?.did === did) await Promise.race([readHolder(true), new Promise((done) => setTimeout(done, ASK_MS))]);
      return current?.did === did;
    },
    recheck: () => void (current && readHolder(true)),
    /** This app was removed here: were it the one they picked, under any DID it had, none is again, on every device. */
    async removed(app: AppSummary | InstalledApp): Promise<void> {
      if (holder && appNamed([app], holder, moves)) await setRoleHolder(role, null);
    },
    /** Adds the one that comes with Alto: the person's own from then on. */
    async addOwn(): Promise<AppSummary> {
      return (await getApp((await storeApp(catalogEntry(entry()!)!)).id))!;
    },
  };
}
