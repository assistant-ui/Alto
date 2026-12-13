// Google Calendar Connector's page: connect Google (read-only Calendar), see which account, which apps may ask, and
// which did. The sign-in is the design's popup path: this page frames appOS's auth proxy and sends it the origin's
// proof; the proxy's button opens the developer's sign-in page (workers/dashboard/connector-pages.ts), which hands back
// a code through the proxy. The home file (backend/index.ts) redeems it with this page's PKCE secret and the client
// secret, and keeps the tokens: the page never holds one.
//
// /connect is the same Connect button alone, for the apps the connector serves to show inside theirs (appos.embed).
import "./styles.css";
import { appos, CloudError, type LiveWorker } from "@assistant-ui/appos";
import { Button } from "appos-ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { AUTH_PROXY_URL, LOCAL_AUTH_PROXY_URL } from "../../../workers/sandbox/src/config";
import type { Status } from "../backend/index";

/** appOS's auth proxy: the local sandbox's for a copy on the local one. */
const AUTH_PROXY = location.hostname.endsWith(".localhost") ? LOCAL_AUTH_PROXY_URL : AUTH_PROXY_URL;
const PROXY_ORIGIN = new URL(AUTH_PROXY).origin;
const embedded = location.pathname === "/connect";

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const s256 = async (v: string) => b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v))));

/** An app as the lists name it: a did:web app by its last part, anything else shortened. */
function appLabel(app: string): string {
  if (app.startsWith("did:web:")) {
    const last = app.split(":").pop() ?? app;
    return last === "calendar" ? "Calendar" : last;
  }
  return app.length > 32 ? `${app.slice(0, 20)}…${app.slice(-6)}` : app;
}

let worker: LiveWorker | undefined;

/** The auth proxy's button, in a frame: it checks this origin's proof, then opens the sign-in popup. */
function ConnectGoogle({ signin, onStatus }: { signin: NonNullable<Status["signin"]>; onStatus: (s: Status) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [note, setNote] = useState<string>();
  useEffect(() => {
    const f = frame.current!;
    let port: MessagePort | undefined;
    const connect = async () => {
      const proof = await fetch("/__appos/proof")
        .then((r) => (r.ok ? (r.json() as Promise<{ did: string; chain: string }>) : undefined))
        .catch(() => undefined);
      if (!proof) return setNote("This copy can't connect: it isn't on an origin appOS can vouch for.");
      const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
      const provider = new URL(signin.page);
      provider.search = new URLSearchParams({ client_id: signin.clientId, challenge: await s256(verifier), authorize: signin.authorize }).toString();
      const channel = new MessageChannel();
      port = channel.port1;
      port.onmessage = async (e) => {
        const d = e.data as { type?: string; result?: { code?: string; redirectUri?: string }; reason?: string };
        if (d.type === "signed-in") {
          setNote("Connecting…");
          try {
            onStatus(await worker!.call<Status>("connect", d.result?.code, verifier, d.result?.redirectUri));
          } catch (err) {
            setNote(errorText(err));
          }
        } else if (d.type === "rejected") setNote("Not connected: the sign-in was cancelled.");
        else if (d.type === "refused") setNote(`appOS's sign-in refused this copy: ${d.reason}`);
      };
      // To the proxy's origin only: it checks the proof against this frame's origin before it speaks for the app.
      f.contentWindow?.postMessage({ type: "appos-auth:connect", ...proof, provider: provider.href, label: "Connect Google" }, PROXY_ORIGIN, [channel.port2]);
    };
    f.addEventListener("load", connect, { once: true });
    f.src = AUTH_PROXY;
    return () => port?.close();
  }, [signin, onStatus]);
  return (
    <div className="py-2">
      <iframe ref={frame} title="Connect Google" className="block h-12 w-full border-0" />
      {note && <p className="pt-1 text-meta text-muted-foreground">{note}</p>}
    </div>
  );
}

function useStatus() {
  const [status, setStatus] = useState<Status>();
  const [problem, setProblem] = useState<string>();
  const load = useCallback(async () => {
    try {
      setStatus(await worker!.call<Status>("status"));
      setProblem(undefined);
    } catch (e) {
      setProblem(errorText(e));
    }
  }, []);
  useEffect(() => void load(), [load]);
  const change = useCallback((s: Status) => {
    setStatus(s);
    setProblem(undefined);
  }, []);
  return { status, problem, setProblem, change };
}

function Connection({ status, change, setProblem }: { status: Status; change: (s: Status) => void; setProblem: (p?: string) => void }) {
  if (!status.configured) return <p className="py-3 text-muted-foreground">appOS's Google client isn't set up yet, so nobody can connect Google here.</p>;
  if (status.account) {
    return (
      <div className="flex items-center gap-2 border-b py-3">
        <span className="flex-1">
          Connected as <b>{status.account.email}</b>
          <span className="text-meta text-muted-foreground"> since {new Date(status.account.since).toLocaleDateString()}</span>
        </span>
        {!embedded && (
          <Button variant="ghost" size="sm" onClick={() => void worker!.call<Status>("disconnect").then(change, (e) => setProblem(errorText(e)))}>
            Disconnect
          </Button>
        )}
      </div>
    );
  }
  return <ConnectGoogle signin={status.signin!} onStatus={change} />;
}

function Connector() {
  const { status, problem, setProblem, change } = useStatus();
  const [callers, setCallers] = useState<string[]>([]);
  useEffect(() => {
    // The apps this build lets ask: its own signed manifest's list.
    void fetch("/manifest.webmanifest")
      .then((r) => r.json())
      .then((m) => setCallers(m?.appos?.service?.callers ?? []))
      .catch(() => {});
  }, []);
  const today = new Date().toISOString().slice(0, 10);
  if (embedded) {
    return (
      <div className="px-1 text-body">
        {status ? <Connection status={status} change={change} setProblem={setProblem} /> : <p className="py-2 text-muted-foreground">{problem ?? "…"}</p>}
        {status && problem && <p className="text-meta text-destructive">{problem}</p>}
      </div>
    );
  }
  return (
    <>
      <p className="py-3 text-muted-foreground">
        Your Google sign-in stays in this app, read-only. The apps below may ask it for your calendar's events through appOS; they never see the sign-in.
      </p>
      {status && <Connection status={status} change={change} setProblem={setProblem} />}
      {problem && <p className="py-2 text-meta text-destructive">{problem}</p>}
      <h2 className="pt-6 pb-2 text-title">Apps that may ask</h2>
      {callers.map((c) => (
        <div key={c} className="truncate border-b py-2 text-meta" title={c}>
          {appLabel(c)} <span className="text-muted-foreground">{c}</span>
        </div>
      ))}
      <h2 className="pt-6 pb-2 text-title">Calls</h2>
      {!status?.usage.length ? (
        <p className="py-2 text-muted-foreground">No app has asked yet.</p>
      ) : (
        status.usage.map((u) => (
          <div key={`${u.day} ${u.app}`} className="flex items-baseline gap-2 border-b py-2 text-meta">
            <span className="w-24 shrink-0 text-muted-foreground">{u.day === today ? "Today" : u.day}</span>
            <span className="min-w-0 flex-1 truncate" title={u.app}>
              {appLabel(u.app)}
            </span>
            <span className="text-muted-foreground">
              {u.calls} call{u.calls === 1 ? "" : "s"}
            </span>
          </div>
        ))
      )}
    </>
  );
}

function Page({ problem }: { problem?: string }) {
  if (embedded) return worker ? <Connector /> : <p className="px-1 py-2 text-body text-muted-foreground">{problem}</p>;
  return (
    <div className="text-body">
      <header className="sticky top-0 z-10 flex h-bar items-center border-b bg-background px-gutter">
        <h1 className="text-title">Google Calendar Connector</h1>
      </header>
      <main className="mx-auto max-w-3xl px-gutter pb-8">{worker ? <Connector /> : <p className="py-6 text-center text-muted-foreground">{problem}</p>}</main>
    </div>
  );
}

/** The person's home file: the one this copy opened, else (as a page another app shows) none until they open the app once. */
async function start(): Promise<{ problem?: string }> {
  let id: string | undefined;
  try {
    id = (await appos.liveFile())?.actor ?? (embedded ? undefined : (await appos.files.open({ kind: "Connector" }))?.ids[0]);
  } catch (e) {
    return { problem: `Open Google Calendar Connector from appOS, signed in. (${errorText(e)})` };
  }
  if (!id) return { problem: embedded ? "Open Google Calendar Connector once from appOS's Home to set it up, then come back." : "Open Google Calendar Connector from appOS's Home." };
  try {
    worker = await appos.liveWorkers.open(id);
    return {};
  } catch (e) {
    return { problem: errorText(e) };
  }
}

void start().then((shown) => createRoot(document.getElementById("root")!).render(<Page {...shown} />));
