// The file an address of Alto's (a file's own, or /chat) opened the last time, for the person signed in. Opened again, its
// frame starts as soon as it is known who that is, while the cloud is asked what the address names, as ever. It starts out
// of sight, as a press's does (opening.ts), and only the cloud's word that it is this person's file there shows it: else
// it goes. An app removed here, or a file this device no longer has, starts nothing.
//
// Kept on this device, one person's at a time, while they are signed in (person-here.ts personStore).
import { appWithBundleId } from "../apps/records/store";
import { backendApp } from "../runtime/backend/app";
import { warmBackend } from "../runtime/backend/warm-info";
import { accountNow, loadAccount } from "../account/session";
import { personStore } from "./person-here";
import { listLiveFiles, type LiveFile } from "../files/livefile/records";
import { cancelPreload, keepOpening, preload } from "./opening";

/** A file: its LiveWorker and its app's DID. */
interface At {
  did: string;
  actor: string;
}
/** The most that are kept: the ones opened last. */
const MOST = 50;

const last = personStore<Readonly<Record<string, At>>>("alto:last-opened", (kept) => (kept && typeof kept === "object" && !Array.isArray(kept) ? (kept as Record<string, At>) : undefined));

const person = () => {
  const account = accountNow();
  return account.status === "signed-in" ? account.user.id : undefined;
};

/** The address `key` opens `at` now for who is signed in; none: nothing. */
export function noteOpened(key: string, at: At | undefined): void {
  const user = person();
  if (!user) return;
  const { [key]: had, ...rest } = last.read() ?? {};
  if (had?.actor === at?.actor && had?.did === at?.did) return;
  last.keep(user, Object.fromEntries([...Object.entries(rest), ...(at ? [[key, at] as const] : [])].slice(-MOST)));
}

/** This device's file `key` opened the last time for who is signed in. */
async function lastOpened(key: string): Promise<LiveFile | undefined> {
  const at = person() === undefined ? undefined : last.read()?.[key];
  return at && (await listLiveFiles()).find((g) => g.actor === at.actor && g.did === at.did);
}

/** Whether somebody was signed in here the last time: who it is now, nobody knows yet. */
export const wasSignedIn = (): boolean => last.read() !== undefined;

let warmed: string | undefined;
/**
 * Asks for what the first calls of the file `key` opened the last time need, beside the read of who is signed in: the cloud gives
 * it to whoever that is (account/early.ts). As the page starts (main.tsx), before the page at the address is even drawn.
 */
export function warmLast(key: string): void {
  const at = warmed === key ? undefined : last.read()?.[key];
  // Once for the page that starts there: its own page asks again as it draws (startAsLast).
  warmed = key;
  if (at) void appWithBundleId(at.did).then((app) => app && warmBackend(backendApp(app), [at.actor])).catch(() => {});
}

/**
 * Starts that file's frame out of sight, at `path` of its app, once it is known that the same person is signed in.
 * `opens(actor)` says which file it is after all: its open takes the frame, and any other file's goes. `stop`: none opens.
 */
export function startAsLast(key: string, path?: string): { opens(actor: string | undefined): void; stop(): void } {
  let over = false;
  let started: { file: LiveFile; release: () => void } | undefined;
  void (async () => {
    warmLast(key);
    await loadAccount();
    const file = await lastOpened(key);
    if (over || !file) return;
    preload(file.id, path);
    started = { file, release: keepOpening(file.id) };
  })().catch(() => {});
  const opens = (actor: string | undefined) => {
    over = true;
    if (!started) return;
    started.release();
    if (started.file.actor !== actor) cancelPreload(started.file.id);
    started = undefined;
  };
  return { opens, stop: () => opens(undefined) };
}
