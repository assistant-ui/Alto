// The shell's end of DBAT: this host's broker, framed once while someone is signed in, so
// each app asks it for its own token, window to window, and the shell never holds one. The shell names itself to the
// broker first (its own client_id): the broker serves apps only in a shell that did. Each app learns where the broker
// is from its hello: its frame name and this origin, the only origin it accepts an answer from.
import { useEffect, useRef, useState, createElement } from "react";
import { guestOf, loadAccount, useAccount } from "../../account/session";
import { wasSignedIn } from "../../files/opening/last-opened";
import "./shown";

// Not "dbat" nor "dbat-N": those are what unstable_dbatBroker (packages/shell/src/dbat.ts freeName) gives other hosts' brokers,
// which may be framed first, and an app finds its broker by frame name.
const BROKER_NAME = "dbat-shell";

let mounted = false;
/** Asks that wait for the broker of somebody signed in (shellBroker). */
const mountWaiters = new Set<() => void>();
/** The longest that takes: the page draws it as soon as it knows who is signed in. */
const MOUNT_MS = 5_000;

/** Where an app finds the broker, while it's framed here; undefined otherwise (an app then has no host tokens). */
export function brokerHello(): { frame: string; host: string } | undefined {
  return mounted ? { frame: BROKER_NAME, host: location.origin } : undefined;
}

/**
 * brokerHello for an app that asks, once it is known who is signed in and their broker is framed. With none, whether that is
 * because nobody is signed in, or something else (the account can't be read).
 */
export async function shellBroker(): Promise<{ dbat: { frame: string; host: string } } | { signedOut: boolean }> {
  const account = await loadAccount();
  // A guest's drafts have it too: the broker gives their apps a token by the guest's cookie.
  if ((account.status === "signed-in" || guestOf(account)) && !mounted)
    await new Promise<void>((resolve) => {
      const done = () => (clearTimeout(late), mountWaiters.delete(done), resolve());
      const late = setTimeout(done, MOUNT_MS);
      mountWaiters.add(done);
    });
  const dbat = brokerHello();
  return dbat ? { dbat } : { signedOut: account.status === "signed-out" };
}

/**
 * The broker's frame, while someone is signed in, or a guest has drafts here. Hidden until the broker asks for a tap (interaction_required: storage
 * access, which this host's own shell never needs), then shown whole at the foot of the page: its button counts a click
 * only when the frame is in full view.
 */
export function DbatBroker() {
  const account = useAccount();
  const ref = useRef<HTMLIFrameElement>(null);
  const [shown, setShown] = useState(false);
  const signedIn = account.status === "signed-in" || !!guestOf(account);
  // It is there by the time who is signed in is known, for somebody who was here: it gives no token before an app asks.
  const framed = signedIn || (account.status === "loading" && wasSignedIn());
  useEffect(() => {
    mounted = signedIn;
    if (mounted) for (const done of [...mountWaiters]) done();
    return () => void (mounted = false);
  }, [signedIn]);
  useEffect(() => {
    if (!framed) return;
    const onMessage = (e: MessageEvent) => {
      const frame = ref.current?.contentWindow;
      if (!frame || e.source !== frame || e.origin !== location.origin) return;
      const d = e.data as { type?: unknown; error?: unknown } | null;
      if (d?.type === "dbat:ready") {
        setShown(false);
        // `shows`: the broker asks this page which of its frames only show a file (shown.ts), before each token.
        frame.postMessage({ type: "dbat:token", client_id: `${location.origin}/oauth-client.json`, shows: true }, location.origin);
      } else if (d?.type === "dbat:error" && d.error === "interaction_required") setShown(true);
      else if (d?.type === "dbat:token") setShown(false);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [framed]);
  if (!framed) return null;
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
