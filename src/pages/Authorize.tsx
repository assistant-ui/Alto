import { useEffect, useState } from "react";
import { loadAccount, signIn, useAccount } from "../lib/cloud";
import { listApps } from "../lib/apps";

// appOS's consent page for agents (docs/oauth.md): /oauth/authorize, where an MCP client, a CLI or git sends the
// person to let it act as them in one file. The cloud checks the request (POST /api/cloud/oauth/request) and keeps
// it signed while the person decides; Allow or Deny (POST /api/cloud/oauth/decide) answers where to send them back.
// The page never sees a code before the person allows, and never sends anyone to an address the client didn't
// register. A request for the person's own workspace (<handle>/mcp, docs/oauth.md "Workspace") names no file: the
// agent reaches what they attach to it, each file with their role there.

interface Checked {
  request: string;
  client: { id: string; name: string; kind: "cimd" | "dcr" | "appos"; host?: string; url?: string; uri?: string; redirectHost: string; localhost: boolean };
  /** The file asked for; absent for a workspace. */
  file?: { name: string; app: string; owner: string; path: string };
  /** The person's own workspace, asked for instead of a file. */
  workspace?: { owner: string; path: string };
  role: "owner" | "editor" | "viewer";
  via: "mcp" | "cli" | "git";
  user: { handle?: string; name?: string };
}

type State =
  | { step: "checking" }
  | { step: "ask"; req: Checked; appName?: string }
  | { step: "sending" }
  | { step: "denied" }
  | { step: "error"; message: string; back?: { redirect: string; client: string } };

const ROLE: Record<Checked["role"], string> = { owner: "owner", editor: "editor", viewer: "viewer" };
const WHAT: Record<Checked["via"], string> = {
  mcp: "use its tools and receive its events",
  cli: "read and change it from the command line",
  git: "clone it and push to it with git",
};

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`/api/cloud/oauth/${path}`, {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const out = (await res.json().catch(() => ({ message: "The appOS cloud didn't answer. Try again." }))) as T & { error?: string; message?: string; redirect?: string; client?: { name: string } };
  if (!res.ok) throw Object.assign(new Error(out.message ?? `The cloud answered ${res.status}.`), { body: out });
  return out;
}

export function Authorize() {
  const account = useAccount();
  const [state, setState] = useState<State>({ step: "checking" });
  // useAccount hears of a sign-in read that ends after it subscribed; one that ended between the first render and
  // then (main.tsx starts it before React renders) told nobody, and this page, outside the shell, has nothing else
  // that renders it again. So render once more when it is known.
  const [, known] = useState(0);
  useEffect(() => {
    let dead = false;
    void loadAccount().then(() => !dead && known((n) => n + 1));
    return () => {
      dead = true;
    };
  }, []);

  useEffect(() => {
    if (account.status !== "signed-in") return;
    let dead = false;
    post<Checked>("request", { query: location.search }).then(
      async (req) => {
        // The app's name, from this device when it has the app.
        const appName = req.file && (await listApps().catch(() => [])).find((a) => a.bundleId === req.file!.app)?.name;
        if (!dead) setState({ step: "ask", req, ...(appName ? { appName } : {}) });
      },
      (e: Error & { body?: { redirect?: string; client?: { name: string } } }) => {
        if (dead) return;
        const back = e.body?.redirect && e.body.client ? { redirect: e.body.redirect, client: e.body.client.name } : undefined;
        setState({ step: "error", message: e.message, ...(back ? { back } : {}) });
      },
    );
    return () => {
      dead = true;
    };
  }, [account.status]);

  async function answer(req: Checked, allow: boolean) {
    setState({ step: "sending" });
    try {
      const { redirect } = await post<{ redirect?: string }>("decide", { request: req.request, allow });
      // A client that registered itself isn't sent anywhere on Deny: its redirect URI is unverified.
      if (redirect) location.assign(redirect);
      else setState({ step: "denied" });
    } catch (e) {
      setState({ step: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }

  let body;
  if (account.status === "loading") body = <p className="consent-note">Checking your sign-in…</p>;
  else if (account.status === "signed-out") {
    body = (
      <>
        <h1>Sign in to continue</h1>
        <p className="consent-note">An app wants to act as you in one of your appOS files. Sign in to see what it asks.</p>
        <div className="consent-actions">
          <button type="button" onClick={() => signIn()}>
            Sign in
          </button>
        </div>
      </>
    );
  } else if (account.status === "unavailable") {
    body = (
      <>
        <h1>Can't continue</h1>
        <p className="consent-note">The appOS cloud is not available here.</p>
      </>
    );
  } else if (state.step === "checking" || state.step === "sending") {
    body = <p className="consent-note">{state.step === "checking" ? "Checking the request…" : "Sending you back…"}</p>;
  } else if (state.step === "denied") {
    body = (
      <>
        <h1>Denied</h1>
        <p className="consent-note">Nothing was shared. You can close this page.</p>
      </>
    );
  } else if (state.step === "error") {
    body = (
      <>
        <h1>Can't allow this</h1>
        <p className="consent-note" role="alert">
          {state.message}
        </p>
        {state.back && (
          <div className="consent-actions">
            <button type="button" className="consent-secondary" onClick={() => location.assign(state.back!.redirect)}>
              Back to {state.back.client}
            </button>
          </div>
        )}
      </>
    );
  } else {
    const { req, appName } = state;
    const me = req.user.handle ? `@${req.user.handle}` : (req.user.name ?? "you");
    body = (
      <>
        <h1>Allow {req.client.name}?</h1>
        {req.workspace ? (
          <p className="consent-lede">
            {req.client.name} wants to connect to <strong>your workspace</strong>: one address for the files you attach to it, with their tools.
          </p>
        ) : (
          <p className="consent-lede">
            {req.client.name} wants to act as you in <strong>{req.file?.name}</strong>
            {appName ? ` (${appName})` : ""}: {WHAT[req.via]}.
          </p>
        )}
        <ul className="consent-facts">
          <li>
            <span>As</span>
            <span>
              {req.workspace ? (
                <>{me}. It reaches no file until you attach one to it, and then does what you can do there.</>
              ) : (
                <>
                  {me}, {ROLE[req.role]}. It can do what you can do in this file, and nothing in your other files.
                </>
              )}
            </span>
          </li>
          <li>
            <span>Client</span>
            <span>
              {req.client.kind === "appos" ? (
                <>appOS's own.</>
              ) : req.client.kind === "cimd" ? (
                <>
                  Published at <span className="consent-path">{req.client.url}</span>
                </>
              ) : (
                <>Registered itself here. appOS can't check its name.</>
              )}
            </span>
          </li>
          <li>
            <span>Returns to</span>
            <span>
              <strong>{req.client.redirectHost}</strong>
            </span>
          </li>
          <li>
            <span>{req.workspace ? "Address" : "File"}</span>
            <span className="consent-path">{req.workspace ? req.workspace.path : req.file?.path}</span>
          </li>
        </ul>
        {req.client.localhost && (
          <p className="consent-warning" role="note">
            This client runs on your computer ({req.client.redirectHost}). Allow it only if you just started it yourself.
          </p>
        )}
        <div className="consent-actions">
          <button type="button" className="consent-secondary" onClick={() => answer(req, false)}>
            Deny
          </button>
          <button type="button" onClick={() => answer(req, true)}>
            Allow
          </button>
        </div>
        <p className="consent-note">{req.workspace ? "Each file you attach to it lists it in that file's Share sheet, where you can revoke it." : "You can see and revoke it any time in the file's Share sheet."}</p>
      </>
    );
  }

  return (
    <div className="consent">
      <main className="consent-card" aria-live="polite">
        <div className="consent-brand">appOS</div>
        {body}
      </main>
    </div>
  );
}
