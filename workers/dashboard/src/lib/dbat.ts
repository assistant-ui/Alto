// The shell's end of DBAT (workers/dashboard/dbat.ts): this host's broker, framed once while someone is signed in, so
// each app asks it for its own token, window to window, and the shell never holds one. The shell names itself to the
// broker first (its own client_id): the broker serves apps only in a shell that did. Each app learns where the broker
// is from its hello (sandbox.ts): its frame name and this origin, the only origin it accepts an answer from.
//
// A file on another host (one the shell is signed in to, host-client.ts) has its own host's broker: framed here the
// first time an app on such a file asks for a token (brokerHelloFor), found as a site finds it (appos-host's unstable_dbatBroker:
// the host's /.well-known/openid-configuration), so the app's calls go to that host with a token of its own too.
import { useEffect, useRef, useState, createElement } from "react";
import { useAccount } from "./cloud";
import { brokerHello as hostBrokerHello, brokerNamed, unstable_dbatBroker, type DbatBroker as HostBroker } from "../../../../packages/appos-host/src/dbat";
import { fileHost, onShellHost } from "../../../../packages/appos-client/src/dbat";
import { clientMetadata } from "../../client-metadata";
import { REMOTE_BROKER_PATH } from "./broker-path";
import { promptQueue } from "./prompt-queue";
import { wordAfterSignIn } from "./connect-wait";

/** The broker's frame name (dbat.ts BROKER_NAME). */
export const BROKER_NAME = "dbat";

let mounted = false;

/** Where an app finds the broker, while it's framed here; undefined otherwise (an app then has no host tokens). */
export function brokerHello(): { frame: string; host: string } | undefined {
  return mounted ? { frame: BROKER_NAME, host: location.origin } : undefined;
}

/** The brokers of other hosts framed here, by the host's origin. */
const remote = new Map<string, HostBroker>();

/**
 * Where an app finds the broker of the host its file is on (`actor`, the LiveWorker it opened): this host's for a
 * cloud file, one on this device or none; else the file's own host's, framed here the first time and waited on for
 * at most a few seconds. Undefined when that host has none.
 */
export async function brokerHelloFor(actor: string | undefined): Promise<{ frame: string; host: string } | undefined> {
  if (onShellHost(actor)) return brokerHello();
  const host = fileHost(actor, location.origin);
  if (!host || missedLately(host) || (retryAfter.get(host) ?? 0) > Date.now()) return undefined;
  const broker = remote.get(host) ?? frameRemote(host);
  if (!broker) return undefined;
  const hello = await hostBrokerHello(broker);
  if (!hello) {
    // Still loading (its metadata or its page): kept, so a late load serves the next ask. A host that said it has no
    // broker isn't asked again for a while, in any window; one that gave no answer (offline, 5xx), or whose broker
    // never loaded, after a minute.
    const named = await Promise.race([brokerNamed(broker), new Promise<"pending">((done) => setTimeout(() => done("pending"), 0))]);
    // One still not loaded after a while loaded broken: dropped, and tried again after the retry wait.
    const stale = Date.now() - (framedAt.get(broker) ?? 0) > STALE_MS;
    if (named === false || named === undefined || stale) {
      broker.destroy();
      remote.delete(host);
      if (named === false) noteMiss(host);
      else retryAfter.set(host, Date.now() + RETRY_MS);
    }
  }
  return hello;
}

/** What each remote broker last said: ready, or that the person must sign in there or let this shell in first. */
type BrokerWord = "ready" | "login_required" | "consent_required";
const remoteWord = new Map<string, BrokerWord>();
/** Waiting for a broker framed again (connectHost) to say how it went. */
const wordWaiters = new Map<string, (word: BrokerWord) => void>();

/** Frames the broker of `host` here, keeping what it says (connectHost reads it). */
function frameRemote(host: string): HostBroker | undefined {
  const me = clientMetadata(location.origin);
  const said = (word: BrokerWord) => {
    remoteWord.set(host, word);
    wordWaiters.get(host)?.(word);
    wordWaiters.delete(host);
  };
  try {
    const broker = unstable_dbatBroker({ host, clientId: me.client_id, redirectUri: me.redirect_uris[0]!, framePath: REMOTE_BROKER_PATH, onReady: () => said("ready"), onSignInRequired: said });
    remote.set(host, broker);
    framedAt.set(broker, Date.now());
    return broker;
  } catch {
    return undefined;
  }
}

/**
 * "Connect home.example.com": the host of the file an app opened wants the person first, to sign in there or to let this
 * shell use their account there (its broker said login_required or consent_required), so the app's own calls get no
 * token. Continue's click opens the host's own sign-in in a window of its own (DbatBroker.signIn), never a frame (Section
 * 7); the host sends it back to this shell's /accounts, it closes then, and the broker asks again.
 */
export interface ConnectPrompt {
  id: number;
  /** The host's name. */
  host: string;
  /**
   * login_required, consent_required: the host's broker said so. unreachable: it never spoke here (the browser keeps
   * this page from a host on the person's local network until they allow it, or the host is offline).
   * `blocked`: the browser said no to the local network for this appOS, so only its site settings can change it.
   */
  reason: "login_required" | "consent_required" | "unreachable";
  blocked?: boolean;
  /** Opens the host's sign-in: run from Continue's own click (a popup needs it). */
  go: () => void;
  answer: (went: boolean) => void;
}
const connectPrompts = promptQueue<ConnectPrompt>();
export const currentConnectPrompt = connectPrompts.current;
export const onConnectPrompts = connectPrompts.on;
/** The dialog's answer; called by PermissionPrompts. Dismissed is a no. */
export const answerConnectPrompt = connectPrompts.answer;

const connecting = new Map<string, Promise<boolean>>();
/** How long the broker, asking again after the sign-in window came back, has to say it's ready. */
const CONNECT_WAIT_MS = 20_000;

/**
 * For an app whose file is on another host whose broker refused this shell (login_required, consent_required): asks
 * the person to connect that host (ConnectPrompt), opens its sign-in, then waits for its broker's word. True once it hands out tokens, so the app asks again. One question per host at a time; false when there is
 * nothing to connect or the person says no.
 */
export function connectHost(actor: string | undefined): Promise<boolean> {
  if (onShellHost(actor)) return Promise.resolve(false);
  const host = fileHost(actor, location.origin);
  // A host found to have no broker at all: nothing the person can connect.
  if (!host || missedLately(host)) return Promise.resolve(false);
  const word = remoteWord.get(host);
  if (word === "ready") return Promise.resolve(true);
  let pending = connecting.get(host);
  if (!pending && !word) {
    pending = reachHost(host).then((r) => r === "reached").finally(() => connecting.delete(host));
    connecting.set(host, pending);
  }
  if (!pending) {
    pending = (async () => {
      const broker = remote.get(host);
      if (!broker) return false;
      let signedIn: Promise<boolean> | undefined;
      const [went] = await connectPrompts.ask({
        host: new URL(host).host,
        reason: word!,
        // The host's own sign-in, in a window of its own (appos-host's DbatBroker.signIn): opened from Continue's click.
        go: () => {
          signedIn = broker.signIn({ popup: true });
        },
      });
      if (!went || !signedIn) return false;
      // The broker asks the host again once the window is back (however long the sign-in took), and says what it answered.
      const said = await wordAfterSignIn<BrokerWord>(
        signedIn,
        (done) => {
          remoteWord.delete(host);
          wordWaiters.set(host, done);
        },
        CONNECT_WAIT_MS,
      );
      if (said !== "ready") wordWaiters.delete(host);
      return said === "ready";
    })().finally(() => connecting.delete(host));
    connecting.set(host, pending);
  }
  return pending;
}

/** When each kept broker was framed: one that hasn't loaded STALE_MS later counts as broken. */
const framedAt = new WeakMap<HostBroker, number>();
const STALE_MS = 30_000;

/** A host that gave no answer to go by (offline, 5xx) is looked up again after RETRY_MS, in this window. */
const retryAfter = new Map<string, number>();
const RETRY_MS = 60_000;

/** How long a host found without a broker isn't looked up again. */
const MISS_MS = 6 * 60 * 60 * 1000;
const missKey = (host: string) => `appos:dbat-miss:${host}`;

function missedLately(host: string): boolean {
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

/**
 * The broker's frame, while someone is signed in. Hidden until the broker asks for a tap (interaction_required: storage
 * access, which this host's own shell never needs), then shown whole at the foot of the page: its button counts a click
 * only when the frame is in full view.
 */
export function DbatBroker() {
  const account = useAccount();
  const ref = useRef<HTMLIFrameElement>(null);
  const [shown, setShown] = useState(false);
  const signedIn = account.status === "signed-in";
  useEffect(() => {
    if (!signedIn) return;
    mounted = true;
    const onMessage = (e: MessageEvent) => {
      const frame = ref.current?.contentWindow;
      if (!frame || e.source !== frame || e.origin !== location.origin) return;
      const d = e.data as { type?: unknown; error?: unknown } | null;
      if (d?.type === "dbat:ready") {
        setShown(false);
        frame.postMessage({ type: "dbat:token", client_id: `${location.origin}/oauth-client.json` }, location.origin);
      } else if (d?.type === "dbat:error" && d.error === "interaction_required") setShown(true);
      else if (d?.type === "dbat:token") setShown(false);
    };
    window.addEventListener("message", onMessage);
    return () => {
      mounted = false;
      window.removeEventListener("message", onMessage);
    };
  }, [signedIn]);
  if (!signedIn) return null;
  return createElement("iframe", {
    ref,
    name: BROKER_NAME,
    src: "/dbat/frame",
    title: "appOS",
    sandbox: "allow-scripts allow-same-origin allow-storage-access-by-user-activation",
    allow: "storage-access",
    "aria-hidden": shown ? undefined : true,
    tabIndex: shown ? undefined : -1,
    style: shown
      ? { position: "fixed", left: 0, right: 0, bottom: 0, width: "100%", height: 56, border: 0, zIndex: 2147483647, background: "Canvas" }
      : { position: "fixed", width: 0, height: 0, border: 0, visibility: "hidden" },
  });
}

/** Whether the browser lets this page reach the person's local network: "denied" once they said no. */
async function localNetworkState(): Promise<PermissionState | undefined> {
  try {
    return (await navigator.permissions.query({ name: "local-network-access" as PermissionName })).state;
  } catch {
    return undefined;
  }
}

/** Hosts whose broker page this page's CSP refused (a broker at a path it doesn't allow, csp.ts). */
const cspBlocked = new Set<string>();
if (typeof document !== "undefined")
  document.addEventListener("securitypolicyviolation", (e) => {
    if (e.effectiveDirective !== "frame-src") return;
    try {
      cspBlocked.add(new URL(e.blockedURI).origin);
    } catch {
      // Not a URL: nothing to keep.
    }
  });

/** Whether the unreachable-host sheet was shown for `host` in this session (Continue or Cancel): it isn't again. */
const askedKey = (host: string) => `appos:connect-asked:${host}`;
function askedThisSession(host: string): boolean {
  try {
    return sessionStorage.getItem(askedKey(host)) !== null;
  } catch {
    return false;
  }
}
function noteAsked(host: string): void {
  try {
    sessionStorage.setItem(askedKey(host), String(Date.now()));
  } catch {
    // Storage blocked: asked again next time.
  }
}

/**
 * "Connect <host>" for a host whose broker never spoke here, only when this browser is what keeps it out: Chrome's
 * local network check (a home server on a tailnet, its permission not granted) or the shell's CSP. A host that is
 * offline or slow gets no sheet ("offline": the app shows its plain offline state), and the sheet shows once per host
 * per session, Cancel included. Continue's click asks the host from this page (which brings up the browser's
 * question), then frames its broker again; "reached" once the broker speaks, so the app asks again (and a host that
 * wants a sign-in gets that sheet next).
 */
async function reachHost(host: string): Promise<"reached" | "declined" | "offline"> {
  const network = await localNetworkState();
  const keptOut = cspBlocked.has(host) || network === "prompt" || network === "denied";
  if (!keptOut) return "offline";
  if (askedThisSession(host)) return "declined";
  noteAsked(host);
  const blocked = network === "denied";
  let reached: Promise<boolean> | undefined;
  const [went] = await connectPrompts.ask({
    host: new URL(host).host,
    reason: "unreachable",
    ...(blocked ? { blocked: true } : {}),
    go: () => {
      reached = (async () => {
        // From the click: Chrome asks the person about the local network for a request this page makes itself.
        const answered = await fetch(`${host}/.well-known/openid-configuration`, { credentials: "omit", cache: "no-store" }).then(
          (r) => r.ok,
          () => false,
        );
        if (!answered) return false;
        cspBlocked.delete(host);
        remote.get(host)?.destroy();
        remote.delete(host);
        retryAfter.delete(host);
        return !!frameRemote(host);
      })();
    },
  });
  if (!went || !reached) return "declined";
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
  return spoke ? "reached" : "declined";
}

/** Whether a host the app's file is on is out of reach for no reason the person can fix here (offline, slow). */
export async function hostOffline(actor: string | undefined): Promise<boolean> {
  if (onShellHost(actor)) return false;
  const host = fileHost(actor, location.origin);
  if (!host || remoteWord.has(host) || missedLately(host)) return false;
  const network = await localNetworkState();
  return !(cspBlocked.has(host) || network === "prompt" || network === "denied");
}
