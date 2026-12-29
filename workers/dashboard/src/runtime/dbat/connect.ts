import { fileHost, onShellHost } from "../../../../../packages/sdk/src/dbat";
import { clientMetadata } from "../../../client-metadata";
import { dbatSignInUrl, hostFrom, returnFrom, returnNote, stillHere } from "./connect-wait";
import { remoteBroker, brokerStatus, frameRemote, restartBroker, waitForBroker, missedLately } from "./remote";
import { connectPrompts } from "./prompts";

const connecting = new Map<string, Promise<boolean>>();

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
    if (host && !new URLSearchParams(location.search).has("error")) frameRemote(host);
    return returnFrom(raw);
  } catch {
    return undefined;
  }
}

/**
 * Add account's last step, right after the host's own sign-in (saved-hosts.ts finishAddHost): the tab goes on to the
 * host's DBAT sign-in, where the person is signed in already. That visit sets the host's broker cookie (it is set only
 * by the host's own pages) and asks once whether this Alto may use the account for apps' tokens; it comes back to
 * /accounts, which goes to `then` (stays in Accounts when none), and takeConnectReturn frames the broker. Without it, an app's first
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
  const word = brokerStatus(host);
  if (word === "ready") return Promise.resolve(true);
  let pending = connecting.get(host);
  if (!pending && !word) {
    pending = reachHost(host).then((r) => r === "reached").finally(() => connecting.delete(host));
    connecting.set(host, pending);
  }
  if (!pending) {
    pending = (async () => {
      const broker = remoteBroker(host);
      if (!broker) return false;
      const [went] = await connectPrompts.ask({
        host: new URL(host).host,
        reason: word!,
        // The host's own sign-in, in this tab (@alto-os/shell's DbatBroker.signIn); back to this page after.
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
        return answered && restartBroker(host);
      })();
    },
  });
  if (!went || !reached) return "declined";
  return (await waitForBroker(host, reached)) ? "reached" : "declined";
}

/** Whether a host the app's file is on is out of reach for no reason the person can fix here (offline, slow). */
export async function hostOffline(actor: string | undefined): Promise<boolean> {
  if (onShellHost(actor)) return false;
  const host = fileHost(actor, location.origin);
  if (!host || brokerStatus(host) || missedLately(host)) return false;
  return !localNetworkKeptOut(await localNetworkState());
}
