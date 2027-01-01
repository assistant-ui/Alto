// A file on another host (one the shell is signed in to) has its own host's broker: framed here the
// first time an app on such a file asks for a token (brokerHelloFor), found as a site finds it (@alto-os/shell's unstable_dbatBroker:
// the host's /.well-known/openid-configuration), so the app's calls go to that host with a token of its own too.
import { brokerHello as hostBrokerHello, brokerNamed, brokerTakesScreens, brokerTakesSecrets, nameOnlyWithSecrets, saysScreens, unstable_dbatBroker, type BrokerHello, type DbatBroker as HostBroker, type FrameOf } from "../../../../../packages/shell/src/dbat";
import { fileHost, onShellHost } from "../../../../../packages/protocol/src/file-host";
import { parseLiveWorkerId } from "../../../../../packages/protocol/src/live-workers";
import { hostSaved } from "../live-workers/saved-hosts";
import { clientMetadata } from "../../../client-metadata";
import { REMOTE_BROKER_PATH } from "./broker-path";
import { wordAfterSignIn } from "./connect-wait";
import { shellBroker } from "./shell";
import { capOfWindow, screenOfWindow } from "./shown";

/** The brokers of other hosts framed here, by the host's origin. */
const remote = new Map<string, HostBroker>();
export const remoteBroker = (host: string) => remote.get(host);

/**
 * Where an app finds the broker of the host its file is on (`actor`, the LiveWorker it opened): this host's for a
 * cloud file, one on this device or none (shellBroker); else the file's own host's, framed here the first time and
 * waited on for at most a few seconds. No `dbat` when that host has none. `quiet` (a page that only shows the file):
 * only a host the person added themselves (hostSaved), and only a broker that hands out tokens without asking the
 * person anything. One framed for such a page shows no Allow sheet; the first page that isn't quiet frames it anew,
 * and the person is asked then. `asks`: the frame the answer goes to, which gets its secret at that broker with it.
 * `screen`: it is a view or locked screen, so only a host whose tokens say which (brokerTakesScreens).
 */
export async function brokerHelloFor(actor: string | undefined, quiet = false, asks?: FrameOf, screen = false): Promise<{ dbat?: BrokerHello; signedOut?: boolean }> {
  if (onShellHost(actor)) return shellBroker();
  const host = fileHost(actor, location.origin);
  if (!host || missedLately(host) || (retryAfter.get(host) ?? 0) > Date.now()) return {};
  if (quiet) {
    // Only a host the person added themselves: a file may name any host (a link opened once), and a page that only
    // shows it loads nothing of a host the person never connected.
    if (!(await hostSaved(parseLiveWorkerId(actor)?.host))) return {};
    if (!remote.has(host)) unasked.add(host);
    if (!(await saidReady(host))) return {};
    if (screen && !brokerTakesScreens(remote.get(host)!)) return {};
  } else if (unasked.delete(host) && remoteWord.get(host) !== "ready") restartBroker(host);
  const broker = frameRemote(host);
  if (!broker) return {};
  const hello = await hostBrokerHello(broker, asks);
  if (remote.get(host) !== broker) return {};
  if (!hello) {
    // Still loading (its metadata or its page): kept, so a late load serves the next ask. A host that said it has no
    // broker isn't asked again for a while, in any window; one that gave no answer (offline, 5xx), or whose broker
    // never loaded, after a minute.
    const named = await Promise.race([brokerNamed(broker), new Promise<"pending">((done) => setTimeout(() => done("pending"), 0))]);
    // One still not loaded after a while loaded broken: dropped, and tried again after the retry wait.
    const stale = Date.now() - (framedAt.get(broker) ?? 0) > STALE_MS;
    if (remote.get(host) === broker && (named === false || named === undefined || stale)) {
      broker.destroy();
      remote.delete(host);
      if (named === false) noteMiss(host);
      else retryAfter.set(host, Date.now() + RETRY_MS);
    }
  }
  return hello ? { dbat: hello } : {};
}

/** The hosts whose broker was framed for a page that only shows a file: it asks the person nothing (allowNeeded). */
const unasked = new Set<string>();
/** How long such a page waits for a broker framed for it to say it hands out tokens. */
const QUIET_WAIT_MS = 4_000;
/**
 * Frames the broker of `host`, if it isn't, and answers whether it takes frames' secrets and says "ready" in time: a
 * host from before them would hand a page that only shows a file a full token, so there its picture isn't drawn, and
 * a broker framed only for such pages is never named this shell (frameRemote), so it serves no frame at all.
 */
async function saidReady(host: string): Promise<boolean> {
  const broker = frameRemote(host);
  if (!broker) return false;
  const until = Date.now() + QUIET_WAIT_MS;
  const waits = () => (brokerTakesSecrets(broker) === undefined || (brokerTakesSecrets(broker) && remoteWord.get(host) === undefined)) && remote.get(host) === broker;
  while (waits() && Date.now() < until) await new Promise((done) => setTimeout(done, 100));
  return remoteWord.get(host) === "ready" && remote.get(host) === broker && brokerTakesSecrets(broker) === true;
}

/** What each remote broker last said: ready, or that the person must sign in there or let this shell in first. */
type BrokerWord = "ready" | "login_required" | "consent_required";
const remoteWord = new Map<string, BrokerWord>();
export const brokerStatus = (host: string) => remoteWord.get(host);

/** Waiting for a broker framed again (connectHost) to say how it went. */
const wordWaiters = new Map<string, (word: BrokerWord) => void>();

/** A host whose broker waits for its Allow tap (storage access): AllowSheet shows it. */
let allowing: { host: string } | undefined;
const allowListeners = new Set<() => void>();
export const currentAllow = () => allowing;

export function onAllow(f: () => void): () => void {
  allowListeners.add(f);
  return () => void allowListeners.delete(f);
}

export function allowNeeded(host: string, on: boolean): void {
  if (on) allowing = { host };
  else if (allowing?.host === host) allowing = undefined;
  else return;
  allowListeners.forEach((f) => f());
}

/** The Allow sheet's Not now, also where the sheet itself failed. */
export const allowNotNow = () => allowing && allowNeeded(allowing.host, false);

/** Frames the broker of `host` here, keeping what it says (connectHost reads it). */
export function frameRemote(host: string): HostBroker | undefined {
  const current = remoteBroker(host);
  if (current) return current;
  const me = clientMetadata(location.origin);
  const said = (word: BrokerWord) => {
    remoteWord.set(host, word);
    wordWaiters.get(host)?.(word);
    wordWaiters.delete(host);
  };
  try {
    const broker = unstable_dbatBroker({ host, clientId: me.client_id, redirectUri: me.redirect_uris[0]!, framePath: REMOTE_BROKER_PATH, onReady: () => said("ready"), onSignInRequired: said, onAllowNeeded: (on) => void (unasked.has(host) || allowNeeded(host, on)), shows: capOfWindow });
    nameOnlyWithSecrets(broker, () => unasked.has(host));
    saysScreens(broker, screenOfWindow);
    remote.set(host, broker);
    framedAt.set(broker, Date.now());
    return broker;
  } catch {
    return undefined;
  }
}

/** When each kept broker was framed: one that hasn't loaded STALE_MS later counts as broken. */
const framedAt = new WeakMap<HostBroker, number>();
const STALE_MS = 30_000;

/** A host that gave no answer to go by (offline, 5xx) is looked up again after RETRY_MS, in this window. */
const retryAfter = new Map<string, number>();
const RETRY_MS = 60_000;

/** How long a host found without a broker isn't looked up again. */
const MISS_MS = 6 * 60 * 60 * 1000;
const missKey = (host: string) => `alto:dbat-miss:${host}`;

export function missedLately(host: string): boolean {
  try {
    const at = Number(localStorage.getItem(missKey(host)));
    return at > 0 && Date.now() - at < MISS_MS;
  } catch {
    return false;
  }
}

function noteMiss(host: string): void {
  try {
    localStorage.setItem(missKey(host), String(Date.now()));
  } catch {
    // Storage blocked: looked up again on the next app that needs it.
  }
}

export function restartBroker(host: string): boolean {
  remote.get(host)?.destroy();
  remote.delete(host);
  retryAfter.delete(host);
  return !!frameRemote(host);
}

/** How long a broker framed again (connectHost) has to say how it went. */
const CONNECT_WAIT_MS = 20_000;

export async function waitForBroker(host: string, reached: Promise<boolean>): Promise<boolean> {
  const said = await wordAfterSignIn<BrokerWord>(
    reached,
    (done) => {
      remoteWord.delete(host);
      wordWaiters.set(host, done);
    },
    CONNECT_WAIT_MS,
  );
  const spoke = said !== "closed" && said !== "timeout";
  if (!spoke) wordWaiters.delete(host);
  return spoke;
}
