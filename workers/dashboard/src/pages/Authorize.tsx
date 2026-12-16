import { useEffect, useState } from "react";
import { useArmed } from "../components/useArmed";
import { useAccount } from "../lib/cloud";
import { signIn } from "../lib/sign-in";
import { listApps } from "../lib/apps";

// appOS's consent page for agents: /oauth/authorize, where an MCP client, a CLI or git sends the
// person to let it act as them in one file. The cloud checks the request (POST /api/cloud/oauth/request) and keeps
// it signed while the person decides; Allow or Deny (POST /api/cloud/oauth/decide) answers where to send them back.
// The page never sees a code before the person allows, and never sends anyone to an address the client didn't
// register.
//
// /oauth/device is the same page for a CLI that asked with the device grant: the
// link carries its code (or the person types it), the cloud says what it asked for (POST /api/cloud/oauth/device),
// and Allow hands the waiting CLI its grant. Nobody is sent anywhere.

interface Checked {
  request: string;
  client: { name: string; kind: "cimd" | "dcr" | "appos"; url?: string; redirectHost?: string; localhost?: boolean };
  /** A device sign-in: what the CLI says it is and where it runs. */
  device?: string;
  /** The file asked for. `under`: the path inside it the agent is limited to. */
  file: { name: string; app: string; path: string; under?: string; agentsOpen?: boolean };
  /** An agent session's MCP server (workers/cloud/agent-session.ts), not a file: `file` names the session. */
  session?: true;
  role: "owner" | "editor" | "viewer";
  via: "mcp" | "cli" | "git";
  user: { handle?: string; name?: string };
}

type State =
  | { step: "code" }
  | { step: "allowed" }
  | { step: "checking" }
  | { step: "ask"; req: Checked; appName?: string }
  | { step: "sending" }
  | { step: "denied" }
  | { step: "error"; message: string; back?: { redirect: string; client: string } };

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

/** `device`: the device page (/oauth/device), for a code a CLI showed. */
export function Authorize({ device = false }: { device?: boolean }) {
  const account = useAccount();
  const [code, setCode] = useState(() => (device ? (new URLSearchParams(location.search).get("user_code") ?? "") : ""));
  const [state, setState] = useState<State>(device && !code ? { step: "code" } : { step: "checking" });
  useEffect(() => {
    if (account.status !== "signed-in" || (device && !code)) return;
    let dead = false;
    (device ? post<Checked>("device", { user_code: code }) : post<Checked>("request", { query: location.search })).then(
      async (req) => {
        // The app's name, from this device when it has the app.
        const appName = (await listApps().catch(() => [])).find((a) => a.bundleId === req.file.app)?.name;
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
  }, [account.status, code]);

  async function answer(req: Checked, allow: boolean) {
    setState({ step: "sending" });
    try {
      const { redirect, allowed } = await post<{ redirect?: string; allowed?: boolean }>("decide", { request: req.request, allow });
      if (allowed) return setState({ step: "allowed" });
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
        <p className="consent-note">{device ? "A program wants to act as you in one of your appOS files. Sign in to see what it asks." : "An app wants to act as you in one of your appOS files. Sign in to see what it asks."}</p>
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
  } else if (state.step === "code") {
    body = (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const typed = String(new FormData(e.currentTarget).get("code") ?? "").trim();
          if (!typed) return;
          setState({ step: "checking" });
          setCode(typed);
        }}
      >
        <h1>Enter the code</h1>
        <p className="consent-note">The code the program showed you, like BCDF-GHJK.</p>
        <input className="consent-code" name="code" aria-label="Code" autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={16} />
        <div className="consent-actions">
          <button type="submit">Continue</button>
        </div>
      </form>
    );
  } else if (state.step === "allowed") {
    body = (
      <>
        <h1>Allowed</h1>
        <p className="consent-note">The program goes on by itself. You can close this page. Accounts (the avatar's menu, Manage accounts) lists it, where you can sign it out.</p>
      </>
    );
  } else if (state.step === "checking" || state.step === "sending") {
    body = <p className="consent-note">{state.step === "checking" ? "Checking the request…" : device ? "Sending…" : "Sending you back…"}</p>;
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
        <h1>Allow {req.device ? "this program" : req.client.name}?</h1>
        <p className="consent-lede">
          {req.session ? (
            <>
              {req.device ? "A program" : req.client.name} wants to connect to your agent session <strong>{req.file.name}</strong>: {req.file.agentsOpen ? "list and open any of your files in it, up to your own access to each, and use their tools and events." : "use the tools and receive the events of the files you open in it."}
            </>
          ) : (
            <>
              {req.device ? "A program" : req.client.name} wants to act as you in <strong>{req.file.name}</strong>
              {appName ? ` (${appName})` : ""}: {WHAT[req.via]}.
            </>
          )}
        </p>
        <ul className="consent-facts">
          <li>
            <span>As</span>
            <span>
              {req.session ? req.file.agentsOpen
                  ? `${me}, in any of your files: it can list and open them in this session (read-only unless it asks for more, never beyond your own access), and use the files you open there. Turn off "Agents can open files" on the session's page to keep it to what you open; disconnect it in Agents, in appOS's menu.`
                  : `${me}, in the files you open in this session, at the role you open each with. Nothing else, and you can disconnect it in Agents, in appOS's menu.` : `${me}, ${req.role}. It can do what you can do in this file, and nothing in your other files.`}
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
          {req.device !== undefined || !req.client.redirectHost ? (
            <li>
              <span>It says</span>
              <span>
                <strong>{req.device ?? "Nothing about itself"}</strong> (its own words: appOS can't check them)
              </span>
            </li>
          ) : (
            <li>
              <span>Returns to</span>
              <span>
                <strong>{req.client.redirectHost}</strong>
              </span>
            </li>
          )}
          <li>
            <span>{req.session ? "Session" : "File"}</span>
            <span className="consent-path">{req.file.path}</span>
          </li>
          {req.file.under && (
            <li>
              <span>Only</span>
              <span>
                <span className="consent-path">/{req.file.under}</span> in the file, nothing else of it
              </span>
            </li>
          )}
        </ul>
        {req.client.redirectHost === undefined && (
          <p className="consent-warning" role="note">
            Allow it only if you started it yourself, or asked your own agent to. Anyone who sends you a code is asking to act as you.
          </p>
        )}
        {req.client.localhost && (
          <p className="consent-warning" role="note">
            This client runs on your computer ({req.client.redirectHost}). Allow it only if you just started it yourself.
          </p>
        )}
        <div className="consent-actions">
          <button type="button" className="consent-secondary" onClick={() => answer(req, false)}>
            Deny
          </button>
          <AllowButton onClick={() => answer(req, true)} />
        </div>
        <p className="consent-note">You can see and end it any time in the file's Share sheet, or in Accounts (the avatar's menu, Manage accounts).</p>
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

/** Allow, live only a moment after the consent shows: a click or key meant for the page before can't answer it. */
function AllowButton({ onClick }: { onClick: () => void }) {
  const armed = useArmed();
  return (
    <button type="button" disabled={!armed} onClick={onClick}>
      Allow
    </button>
  );
}
