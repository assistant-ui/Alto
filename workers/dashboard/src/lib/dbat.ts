// The shell's end of DBAT (workers/dashboard/dbat.ts): this host's broker, framed once while someone is signed in, so
// each app asks it for its own token, window to window, and the shell never holds one. The shell names itself to the
// broker first (its own client_id): the broker serves apps only in a shell that did. Each app learns where the broker
// is from its hello (sandbox.ts): its frame name and this origin, the only origin it accepts an answer from.
//
// A file on another host (one the shell is signed in to, host-client.ts) has its own host's broker: framed here the
// first time an app on such a file asks for a token (brokerHelloFor), found as a site finds it (@alto-os/host's unstable_dbatBroker:
// the host's /.well-known/openid-configuration), so the app's calls go to that host with a token of its own too.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, createElement } from "react";
import { useAccount } from "./cloud";
import { brokerHello as hostBrokerHello, brokerNamed, unstable_dbatBroker, type DbatBroker as HostBroker } from "../../../../packages/host/src/dbat";
import { fileHost, onShellHost } from "../../../../packages/sdk/src/dbat";
import { clientMetadata } from "../../client-metadata";
import { REMOTE_BROKER_PATH } from "./broker-path";
import { promptQueue } from "./prompt-queue";
import { dbatSignInUrl, hostFrom, returnFrom, returnNote, stillHere, wordAfterSignIn } from "./connect-wait";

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
/** Waiting for a broker framed again (reachHost) to say how it went. */
const wordWaiters = new Map<string, (word: BrokerWord) => void>();

/** A host whose broker waits for its Allow tap (storage access): AllowSheet shows it. */
let allowing: { host: string } | undefined;
const allowListeners = new Set<() => void>();
function allowNeeded(host: string, on: boolean): void {
  if (on) allowing = { host };
  else if (allowing?.host === host) allowing = undefined;
  else return;
  allowListeners.forEach((f) => f());
}

/** Whether a host's broker waits for its Allow tap: Layout steps Settings aside meanwhile, as a modal keeps the tap out. */
export function useAllowWanted(): boolean {
  return useAllowing() !== undefined;
}
/** The host whose broker waits for its Allow tap, if any. */
function useAllowing(): { host: string } | undefined {
  return useSyncExternalStore(onAllow, () => allowing);
}
function onAllow(f: () => void): () => void {
  allowListeners.add(f);
  return () => void allowListeners.delete(f);
}

/** Frames the broker of `host` here, keeping what it says (connectHost reads it). */
function frameRemote(host: string): HostBroker | undefined {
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

/**
 * "Connect home.example.com": the host of the file an app opened wants the person first, to sign in there or to let this
 * shell use their account there (its broker said login_required or consent_required), so the app's own calls get no
 * token. Continue's click sends the whole tab to the host's own sign-in (DbatBroker.signIn), never a popup or a frame
 * (Section 7). Being a visit of the host's own, it sets the host's broker cookie; the host sends the tab back to this
 * shell's /accounts, which goes back to the page the person was on (takeConnectReturn), and its broker asks again.
 */
export interface ConnectPrompt {
  id: number;
  /** The host's name. */
  host: string;
  /**
   * login_required, consent_required: the host's broker said so. unreachable: it never spoke here (the browser keeps
   * this page from a host on the person's local network until they allow it, or the host is offline).
   * `blocked`: the browser said no to the local network for this Alto, so only its site settings can change it.
   */
  reason: "login_required" | "consent_required" | "unreachable";
  blocked?: boolean;
  /** Continue: run from its own click (the browser's local network question needs one). */
  go: () => void;
  answer: (went: boolean) => void;
}
const connectPrompts = promptQueue<ConnectPrompt>();
export const currentConnectPrompt = connectPrompts.current;
export const onConnectPrompts = connectPrompts.on;
/** The dialog's answer; called by PermissionPrompts. Dismissed is a no. */
export const answerConnectPrompt = connectPrompts.answer;

const connecting = new Map<string, Promise<boolean>>();
/** How long a broker framed again (reachHost) has to say how it went. */
const CONNECT_WAIT_MS = 20_000;

/** The page to come back to after a host's sign-in (connectHost), kept for this tab while it is away. */
const RETURN_KEY = "alto:connect-return";

/** How long Continue waits for this page to leave for the host's sign-in before it counts as not gone. */
const LEAVE_MS = 10_000;

/**
 * The page this tab left for a host's sign-in, once and only lately (the host sends it back to /accounts), or undefined.
 * The host's broker is framed here at once (unless the person said no there): where the browser wants a tap for it
 * (Safari's storage access), its Allow sheet shows now, at the end of connecting, not when an app first needs the host.
 */
export function takeConnectReturn(): string | undefined {
  try {
    const raw = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
    const host = hostFrom(raw);
    if (host && !new URLSearchParams(location.search).has("error") && !remote.has(host)) frameRemote(host);
    return returnFrom(raw);
  } catch {
    return undefined;
  }
}

/**
 * Add account's last step, right after the host's own sign-in (saved-hosts.ts finishAddHost): the tab goes on to the
 * host's DBAT sign-in, where the person is signed in already. That visit sets the host's broker cookie (it is set only
 * by the host's own pages) and asks once whether this Alto may use the account for apps' tokens; it comes back to
 * /accounts, which goes to `then` (stays in Settings' Accounts when none), and takeConnectReturn frames the broker. Without it, an app's first
 * file on the host met "Connect <host>" right after the person had connected it. True when the tab is leaving; false
 * for a host with no DBAT sign-in (or none found now), which has nothing more to connect.
 */
export async function connectAddedHost(host: string, then?: string): Promise<boolean> {
  if (host === location.origin) return false;
  const meta = await fetch(`${host}/.well-known/openid-configuration`, { credentials: "omit", cache: "no-store" })
    .then((r) => (r.ok ? r.json() : undefined))
    .catch(() => undefined);
  const me = clientMetadata(location.origin);
  const to = dbatSignInUrl(meta, host, me.client_id, me.redirect_uris[0]!);
  if (!to) return false;
  try {
    sessionStorage.setItem(RETURN_KEY, returnNote(then, Date.now(), host));
  } catch {
    // Storage blocked: the person comes back to Accounts, and the broker is framed when an app needs it.
  }
  location.assign(to);
  return true;
}

function forgetReturn(): void {
  try {
    sessionStorage.removeItem(RETURN_KEY);
  } catch {
    // Storage blocked: nothing was kept.
  }
}

/**
 * For an app whose file is on another host whose broker refused this shell (login_required, consent_required): asks
 * the person to connect that host (ConnectPrompt), and Continue leaves for its sign-in (this page comes back after,
 * and the app asks again). True once the host hands out tokens; one question per host at a time; false when there is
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
      const [went] = await connectPrompts.ask({
        host: new URL(host).host,
        reason: word!,
        // The host's own sign-in, in this tab (@alto-os/host's DbatBroker.signIn); back to this page after.
        go: () => {
          try {
            sessionStorage.setItem(RETURN_KEY, returnNote(location.pathname + location.search + location.hash, Date.now(), host));
          } catch {
            // Storage blocked: the person comes back to Accounts.
          }
          broker.signIn();
        },
      });
      if (!went) return false;
      // Continue: this page is leaving, and its app asks again when it comes back. One still here (Back from the host,
      // or no sign-in page to go to) didn't connect: its call fails as it was, and Connect may ask again.
      await stillHere(window, LEAVE_MS);
      forgetReturn();
      return false;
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
const missKey = (host: string) => `alto:dbat-miss:${host}`;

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
    title: "Alto",
    sandbox: "allow-scripts allow-same-origin allow-storage-access-by-user-activation",
    allow: "storage-access",
    "aria-hidden": shown ? undefined : true,
    tabIndex: shown ? undefined : -1,
    style: shown
      ? { position: "fixed", left: 0, right: 0, bottom: 0, width: "100%", height: 56, border: 0, zIndex: 2147483647, background: "Canvas" }
      : { position: "fixed", width: 0, height: 0, border: 0, visibility: "hidden" },
  });
}

const FRAME_HIDDEN = "position:fixed;width:0;height:0;border:0;visibility:hidden";
const browserName = () => (/Safari\//.test(navigator.userAgent) && !/Chrome|Chromium|CriOS|Android/.test(navigator.userAgent) ? "Safari" : "Your browser");

/**
 * "Safari needs your OK for Alto to reach home.example.com.": a strip at the foot of the page, never in an app's area,
 * since reaching a host is the shell's business, not any app's. A host's broker waits for a tap for storage access (only
 * where the browser wants one, once per browser and host: after it, its refresh cookie carries on), and only a tap in
 * its own frame counts. That frame draws what it likes, so it is never in one of Alto's dialogs, where it would pass for
 * Alto's: it lies below Alto's words, across the page, under a line that says whose it is. Not now hides both; the app's
 * ask then times out as it would.
 */
export function AllowSheet() {
  const want = useAllowing();
  useLayoutEffect(() => {
    const frame = want && remote.get(want.host)?.frame;
    if (!frame) return;
    frame.style.cssText = `position:fixed;left:0;right:0;bottom:0;width:100%;height:${ALLOW_FRAME_PX}px;border:0;z-index:2147483647;background:Canvas;color-scheme:light dark`;
    return () => void (frame.style.cssText = FRAME_HIDDEN);
  }, [want]);
  if (!want) return null;
  const host = new URL(want.host).host;
  return createElement(
    "div",
    { className: "allow-sheet fixed inset-x-0 z-2147483646 border-t border-t-line bg-background text-ui leading-ui", role: "region", "aria-label": `Allow ${host}`, style: { bottom: ALLOW_FRAME_PX } },
    createElement(
      "div",
      { className: "flex items-center gap-3 py-2 px-4" },
      createElement("p", { className: "m-0 flex-1 min-w-0 wrap-anywhere" }, `${browserName()} needs your OK for Alto to reach ${host}.`),
      createElement("button", { type: "button", className: "secondary", onClick: () => allowNeeded(want.host, false) }, "Not now"),
    ),
    createElement("p", { className: "m-0 py-1 px-4 border-t border-t-line text-muted-foreground wrap-anywhere" }, `Below is a page of ${host}, not Alto's:`),
  );
}
/** The height of a host's own page in AllowSheet. */
const ALLOW_FRAME_PX = 64;

/** Whether the browser lets this page reach the person's local network: "denied" once they said no. */
async function localNetworkState(): Promise<PermissionState | undefined> {
  try {
    return (await navigator.permissions.query({ name: "local-network-access" as PermissionName })).state;
  } catch {
    return undefined;
  }
}

/** Whether the unreachable-host sheet was shown for `host` in this session (Continue or Cancel): it isn't again. */
const askedKey = (host: string) => `alto:connect-asked:${host}`;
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

/** Whether this browser keeps this page from the person's local network (its permission not granted), so a host there can't be reached until they allow it. */
const localNetworkKeptOut = (network: PermissionState | undefined) => network === "prompt" || network === "denied";

/**
 * "Connect <host>" for a host whose broker never spoke here, only when this browser is what keeps it out: Chrome's
 * local network check (a home server on a tailnet, its permission not granted). The shell's CSP lets every host's
 * /dbat/frame in (csp.ts), and frameRemote frames a broker nowhere else, so the CSP never keeps one out. A host that is
 * offline or slow gets no sheet ("offline": the app shows its plain offline state), and the sheet shows once per host
 * per session, Cancel included. Continue's click asks the host from this page (which brings up the browser's
 * question), then frames its broker again; "reached" once the broker speaks, so the app asks again (and a host that
 * wants a sign-in gets that sheet next).
 */
async function reachHost(host: string): Promise<"reached" | "declined" | "offline"> {
  const network = await localNetworkState();
  if (!localNetworkKeptOut(network)) return "offline";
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
  return !localNetworkKeptOut(await localNetworkState());
}
