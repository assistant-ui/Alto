// The app that holds one of the person's roles, as the shell needs it at once and everywhere: the one they picked
// in Settings, or the one that comes with Alto (`own`), which a press adds. The assistant and
// the store are each one of these.
import { useSyncExternalStore } from "react";
import { copyOf } from "../../app-moves";
import { lastApps, listApps, onAppsChanged } from "../apps/records/store";
import type { AppSummary, InstalledApp } from "../apps/records/model";
import { isUnread, loadAccount } from "./session";
import { onPersonHere, personHere, personStore } from "./person-here";
import { appNamed, committedMoves } from "../apps/updates/identities";
import type { BROWSE_ENTRY } from "../apps/catalog/public-apps";
import { canHoldRole, type RoleName } from "../../../../packages/app-bundle/src/app-roles";
import { loadRoles, onRolesChanged, setRoleHolder } from "./roles-account";
import { shownName } from "../../../../packages/protocol/src/shown-name";

export interface Holder {
  /** Its app's DID, and the app itself: none for Alto's own where it isn't here yet. */
  did: string;
  app?: AppSummary;
  /** Its name, as Alto's own lines say it. */
  name: string;
  /** The one that comes with Alto, for a person who picked none. */
  own?: true;
}

/** The app the person picked themselves; undefined for the one that comes with Alto, and for none. */
export const pickedApp = (holder: Holder | null | undefined): AppSummary | undefined => (holder?.own ? undefined : holder?.app);

/** Every read of the apps makes new objects: whether they say the same of it. */
const sameApp = (a: AppSummary | undefined, b: AppSummary | undefined) => a === b || JSON.stringify(a) === JSON.stringify(b);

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
  /** The DID of the one that didn't come up here (giveUp), until they pick another. */
  let down: string | undefined;
  const listeners = new Set<() => void>();
  /** The holder's DID as last read for who is here ("": none), for how it looks until it is read again. */
  const kept = personStore<string>(`alto:role-${role}`, (was) => (typeof was === "string" ? was : undefined));
  let before: { holder: Holder | null | undefined } | undefined;
  onPersonHere(() => (before = undefined));

  /** Who it is now: undefined until the account and the apps say, null for what the shell has itself. */
  const who = () => whoOf(user, holder, apps);
  function whoOf(user: string | null | undefined, holder: string | null | undefined, apps: AppSummary[] | undefined): Holder | null | undefined {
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
    let next = who();
    if (next && next.did === down) next = null;
    if (next === current || (next && current && next.did === current.did && next.own === current.own && sameApp(next.app, current.app))) return;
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
    if (!isUnread(account)) {
      const now = account.status === "signed-in" ? account.user.id : null;
      if (now !== user) {
        user = now;
        holder = now ? undefined : null;
        settle();
      }
      if (!now) return;
    }
    const asked = user;
    const roles = await loadRoles(again);
    if (asked !== user) return;
    const now = roles ? (roles.holders[role] ?? null) : (holder ?? null);
    if (now !== holder) down = undefined;
    holder = now;
    if (roles && user) kept.keep(user, now ?? "");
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
  }

  function subscribe(fn: () => void) {
    listeners.add(fn);
    start();
    return () => void listeners.delete(fn);
  }
  const now = () => current;
  /** Read once: what is drawn first stays till the account says. */
  const shown = () => {
    if (current !== undefined) return current;
    const [was, here] = [kept.read(), lastApps()];
    if (was === undefined || !here) return undefined;
    return (before ??= { holder: whoOf(personHere(), was || null, here) }).holder;
  };

  return {
    now,
    subscribe,
    use: (): Holder | null | undefined => useSyncExternalStore(subscribe, now),
    /** The same, and until it is read, who it was here last: for its name and picture alone, never for what it may do. */
    useShown: (): Holder | null | undefined => useSyncExternalStore(subscribe, shown),
    async is(did: string, ask: boolean): Promise<boolean> {
      if (current === undefined)
        await new Promise<void>((resolve) => {
          const off = subscribe(() => current !== undefined && (off(), resolve()));
          if (current !== undefined) (off(), resolve());
        });
      if (ask && current?.did === did) await Promise.race([readHolder(true), new Promise((done) => setTimeout(done, ASK_MS))]);
      return current?.did === did;
    },
    /**
     * Whether `did` holds it by the account's own word, for what must not be given on less: undefined when that can't be read,
     * and no where Alto's own only stands in for a picked app that isn't here. `ask`: read anew, however long that takes.
     */
    async holds(did: string, ask: boolean): Promise<boolean | undefined> {
      const { is } = this;
      await is(did, false);
      if (!(await loadRoles(ask))) return undefined;
      await readHolder();
      return current?.did === did && !(holder && current.own);
    },
    /** Its app can't open or shows nothing: what the shell has itself does the job, until they pick another or the page is loaded again. */
    giveUp: () => ((down = current?.did), settle()),
    recheck: () => void (current && readHolder(true)),
    /** This app was removed here: were it the one they picked, under any DID it had, none is again, on every device. */
    async removed(app: AppSummary | InstalledApp): Promise<void> {
      if (holder && appNamed([app], holder, moves)) await setRoleHolder(role, null);
    },
  };
}
