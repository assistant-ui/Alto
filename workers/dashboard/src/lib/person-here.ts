// Whose this device's memory of the Alto cloud is to show: the files a person had here (files/livefile/records.ts), their tabs and what
// they put on Home. Who is signed in says so; before that is read, or offline, whoever it was last (kept here).
import { accountNow, onAccountChanged, onSignIn, personNow, signOutUnderWay, useAccount, type Account, type AccountUser } from "../account/session";
import { committed, META, req, store } from "./db";
import { deviceStore } from "../platform/storage/device-store";
import { PERSON_KEY, signInEnded } from "../account/sign-in/sign-in";
import { signOutNoted } from "../account/sign-in/signing-out";

/** Their id; "" for nobody; undefined where this browser never knew. */
const last = deviceStore<string | undefined>(PERSON_KEY, (kept) => (typeof kept === "string" ? kept : undefined));

/** Whether it is known who is signed in, or that nobody is. Until it is, nothing is taken away from anybody. */
export const personKnown = (): boolean => personNow() !== undefined;
/** Their user id; null for nobody; undefined while it isn't known, and wasn't here before. */
export const personHere = (): string | null | undefined => {
  const now = personNow();
  if (now !== undefined) return now;
  const was = last.read();
  return was === undefined ? undefined : was || null;
};

/**
 * Whether something of `user`'s may be written to this device now: they are signed in, and no sign-out has begun, in any tab.
 * Read anew each time from what the tabs share: a tab that was asleep meanwhile, or hears of it late, writes nothing either.
 */
const mayKeep = (user: string): boolean => {
  const now = accountNow();
  return now.status === "signed-in" && now.user.id === user && last.read() === user && !signOutUnderWay() && signOutNoted()?.user !== user;
};

const forgets = new Set<() => void>();
/** Clears every personStore: as a sign-out begins, in each tab, again right before its page goes (account/sign-in/sign-out.ts), and whenever nobody is signed in. */
export const forgetKept = (): void => {
  for (const forget of forgets) forget();
};
onSignIn((now) => now === "signing-out" && forgetKept());

/**
 * A small thing of the person's that the shell keeps on this device (device-store.ts), so that it shows at once the next
 * time: one person's at a time, never another's, and gone with their sign-in. `parse` reads it (undefined: it is none).
 */
export function personStore<T>(key: string, parse: (kept: unknown) => T | undefined) {
  const device = deviceStore<{ user: string; kept: T } | null>(key, (raw) => {
    const { user, kept } = (raw ?? {}) as { user?: unknown; kept?: unknown };
    const it = typeof user === "string" ? parse(kept) : undefined;
    return it === undefined ? null : { user: user as string, kept: it };
  });
  const theirs = (it: { user: string; kept: T } | null) => (it && it.user === personHere() ? it.kept : undefined);
  const forget = () => {
    device.change(() => null);
    try {
      // Also what isn't read any more: kept in another form, by an older build.
      localStorage.removeItem(key);
    } catch {
      /* storage blocked: nothing is kept */
    }
  };
  forgets.add(forget);
  return {
    /** What is kept of who is here, or was last while that isn't known yet. */
    read: (): T | undefined => theirs(device.read()),
    use: (): T | undefined => theirs(device.use()),
    /** Keeps `kept` as `user`'s: only while it may be. */
    keep(user: string, kept: T): void {
      if (!mayKeep(user)) return;
      device.change((was) => (was?.user === user && JSON.stringify(was.kept) === JSON.stringify(kept) ? was : { user, kept }));
    },
  };
}

/** Their name and picture, as last read: what shows of them until the sign-in is read again. */
const face = personStore<AccountUser>("alto:person-face", (kept) => (typeof (kept as AccountUser | null)?.id === "string" ? (kept as AccountUser) : undefined));
/** The sign-in to show: as it is, and while it is still being read, whoever was here last, so that nothing of theirs comes in late. For showing alone: only useAccount says that they are signed in. */
export function useAccountShown(): Account {
  const account = useAccount();
  const user = face.use();
  return account.status === "loading" && user ? { status: "signed-in", user } : account;
}

const listeners = new Set<() => void>();
/** Calls `fn` once it is known, and when it is somebody else, or nobody any more. */
export const onPersonHere = (fn: () => void): void => void listeners.add(fn);

let was = personNow();
/** Once it is noted whose this device's memory is. */
const readFace = () => {
  const now = accountNow();
  if (now.status === "signed-out") return forgetKept();
  if (now.status !== "signed-in") return;
  const { id, name, email, image } = now.user;
  face.keep(id, { id, name, email, image });
};
readFace();
onAccountChanged(() => {
  heard();
  readFace();
});
function heard() {
  const now = personNow();
  if (now === undefined || now === was) return;
  was = now;
  signInEnded();
  last.change(() => now ?? "");
  for (const fn of listeners) fn();
}

/** What begins the key of each account that had its Home here (home-sync.ts). */
export const HOME_OF = "home-sync:";
/** Whether no other account than `user` (null: none at all) was ever on this device: what it kept before it wrote down whose, is theirs. */
export async function onlyPersonHere(user: string | null): Promise<boolean> {
  const keys = (await req((await store("readonly", META)).getAllKeys(IDBKeyRange.bound(HOME_OF, `${HOME_OF}\uffff`)))) as string[];
  return keys.every((key) => user !== null && key === HOME_OF + user);
}

/** The accounts that were here as this browser first ran the build of Dec 28, 2026. */
const EARLY = "people-early";
/** Notes them, once: before Home notes who is here now (home-sync.ts). */
export async function noteEarly(): Promise<void> {
  const meta = await store("readwrite", META);
  if ((await req(meta.get(EARLY))) !== undefined) return;
  const keys = (await req(meta.getAllKeys(IDBKeyRange.bound(HOME_OF, `${HOME_OF}\uffff`)))) as string[];
  await committed(meta.put(keys.map((key) => key.slice(HOME_OF.length)), EARLY));
}
const early = async () => ((await req((await store("readonly", META)).get(EARLY))) as string[] | undefined) ?? [];
export const anyEarly = async (): Promise<boolean> => (await early()).length > 0;
/** Whether `user` was among them, or nobody was: else they came here only after somebody else. */
export async function earlyHere(user: string): Promise<boolean> {
  const then = await early();
  return !then.length || then.includes(user);
}
