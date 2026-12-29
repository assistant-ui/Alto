// A file on another host (one the shell is signed in to, host-client.ts) has its own host's broker: framed here the
// first time an app on such a file asks for a token (brokerHelloFor), found as a site finds it (@alto-os/shell's unstable_dbatBroker:
// the host's /.well-known/openid-configuration), so the app's calls go to that host with a token of its own too.
import { brokerHello as hostBrokerHello, brokerNamed, unstable_dbatBroker, type DbatBroker as HostBroker } from "../../../../../packages/shell/src/dbat";
import { fileHost, onShellHost } from "../../../../../packages/sdk/src/dbat";
import { clientMetadata } from "../../../client-metadata";
import { REMOTE_BROKER_PATH } from "../../lib/broker-path";
import { wordAfterSignIn } from "./connect-wait";
import { shellBroker } from "./shell";

/** The brokers of other hosts framed here, by the host's origin. */
const remote = new Map<string, HostBroker>();
export const remoteBroker = (host: string) => remote.get(host);

/**
 * Where an app finds the broker of the host its file is on (`actor`, the LiveWorker it opened): this host's for a
 * cloud file, one on this device or none (shellBroker); else the file's own host's, framed here the first time and
 * waited on for at most a few seconds. No `dbat` when that host has none. `quiet`: only a broker that hands out tokens
 * already, as one framed now may want the person first (AllowSheet).
 */
export async function brokerHelloFor(actor: string | undefined, quiet = false): Promise<{ dbat?: { frame: string; host: string }; signedOut?: boolean }> {
  if (onShellHost(actor)) return shellBroker();
  const host = fileHost(actor, location.origin);
  if (!host || missedLately(host) || (retryAfter.get(host) ?? 0) > Date.now()) return {};
  if (quiet && remoteWord.get(host) !== "ready") return {};
  const broker = frameRemote(host);
  if (!broker) return {};
  const hello = await hostBrokerHello(broker);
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

/** What each remote broker last said: ready, or that the person must sign in there or let this shell in first. */
type BrokerWord = "ready" | "login_required" | "consent_required";
const remoteWord = new Map<string, BrokerWord>();
export const brokerStatus = (host: string) => remoteWord.get(host);

/** Waiting for a broker framed again (reachHost) to say how it went. */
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
    const broker = unstable_dbatBroker({ host, clientId: me.client_id, redirectUri: me.redirect_uris[0]!, framePath: REMOTE_BROKER_PATH, onReady: () => said("ready"), onSignInRequired: said, onAllowNeeded: (on) => allowNeeded(host, on) });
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

/** How long a broker framed again (reachHost) has to say how it went. */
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
