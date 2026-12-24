import { useEffect, useState } from "react";
import { useArmed } from "../components/useArmed";
import { useAccount } from "../lib/cloud";
import { signIn } from "../lib/sign-in";
import { listApps } from "../lib/apps";
import { fileName, shownName } from "../lib/shown-name";

const consentWarning = "consent-warning m-0 py-2.5 px-3 border border-danger rounded-sm text-danger text-ui";

const consentPath = "consent-path font-mono text-caption";

const consentSecondary = "consent-secondary border border-border bg-background text-foreground hover:bg-subtle";

const consentActions = "consent-actions flex justify-end gap-2 [&_button]:h-9 [&_button]:min-w-24 [&_button]:rounded-sm max-sm:[&_button]:flex-1";

const consentNote = "consent-note m-0 text-muted-foreground text-ui";

// Alto's consent page for agents: /oauth/authorize, where an MCP client, a CLI or git sends the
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
  const out = (await res.json().catch(() => ({ message: "The Alto cloud didn't answer. Try again." }))) as T & { error?: string; message?: string; redirect?: string; client?: { name: string } };
  if (!res.ok) throw Object.assign(new Error(out.message ?? `Something went wrong (${res.status}). Try again.`), { body: out });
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
  if (account.status === "loading") body = <p className={consentNote}>Checking your sign-in…</p>;
  else if (account.status === "signed-out") {
    body = (
      <>
        <h1>Sign in to continue</h1>
        <p className={consentNote}>An agent wants to act as you in one of your Alto files. Sign in to see what it asks.</p>
        <div className={consentActions}>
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
        <p className={consentNote}>{account.unreachable ? "Alto can't reach the cloud right now. Try again in a moment." : "The Alto cloud is not available here."}</p>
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
        <p className={consentNote}>The code the agent showed you, like BCDF-GHJK.</p>
        {/* The device page's code (Authorize, /oauth/device): typed as the program showed it. */}
        <input className="consent-code w-full box-border py-2.5 px-3 border border-border rounded-sm bg-transparent text-inherit not-italic text-[length:20px] leading-[1.2] font-mono font-book tracking-[0.12em] text-center uppercase" name="code" aria-label="Code" autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={16} />
        <div className={consentActions}>
          <button type="submit">Continue</button>
        </div>
      </form>
    );
  } else if (state.step === "allowed") {
    body = (
      <>
        <h1>Allowed</h1>
        <p className={consentNote}>The agent can continue now. You can close this page. To revoke it later, open Manage accounts from the avatar's menu.</p>
      </>
    );
  } else if (state.step === "checking" || state.step === "sending") {
    body = <p className={consentNote}>{state.step === "checking" ? "Checking the request…" : device ? "Sending…" : "Sending you back…"}</p>;
  } else if (state.step === "denied") {
    body = (
      <>
        <h1>Denied</h1>
        <p className={consentNote}>Nothing was shared. You can close this page.</p>
      </>
    );
  } else if (state.step === "error") {
    body = (
      <>
        <h1>Can't allow this</h1>
        <p className={consentNote} role="alert">
          {state.message}
        </p>
        {state.back && (
          <div className={consentActions}>
            <button type="button" className={consentSecondary} onClick={() => location.assign(state.back!.redirect)}>
              Back to {state.back.client}
            </button>
          </div>
        )}
      </>
    );
  } else {
    const { req, appName } = state;
    const agent = req.client.name;
    const file = fileName(req.file.name) ?? "Untitled";
    // Any client may name itself Alto; only Alto's own (kind "appos") shows as it.
    const who = req.device || agent === "An agent" ? "An agent" : req.client.kind === "appos" ? agent : shownName(agent, req.client.url ?? "");
    const me = req.user.handle ? `@${req.user.handle}` : (req.user.name ?? "you");
    body = (
      <>
        <h1>Allow {who === "An agent" ? "this agent" : who}?</h1>
        <p className="consent-lede m-0 wrap-anywhere">
          {req.session ? (
            <>
              {who} wants to connect to your agent session <strong>{file}</strong>: {req.file.agentsOpen ? "list and open any of your files in it, up to your own access to each, and use their tools and events." : "use the tools and receive the events of the files you open in it."}
            </>
          ) : (
            <>
              {who} wants to act as you in <strong>{file}</strong>
              {appName ? ` (${appName})` : ""}: {WHAT[req.via]}.
            </>
          )}
        </p>
        <ul className="consent-facts list-none m-0 p-0 grid gap-0 border-t border-t-border [&_li]:grid [&_li]:grid-cols-[88px_1fr] [&_li]:gap-3 [&_li]:py-2.5 [&_li]:px-0 [&_li]:border-b [&_li]:border-b-border [&_li]:text-ui [&_li>span:first-child]:text-muted-foreground [&_li>span:last-child]:min-w-0 [&_li>span:last-child]:wrap-anywhere">
          <li>
            <span>As</span>
            <span>
              {req.session ? req.file.agentsOpen
                  ? `${me}, in any of your files: it can list and open them in this session (read-only unless it asks for more, never beyond your own access), and use the files you open there. Turn off "Agents can open files" on the session's page to keep it to what you open; disconnect it in Alto's Agents.`
                  : `${me}, in the files you open in this session, at the role you open each with. Nothing else, and you can disconnect it in Alto's Agents.` : `${me}, ${req.role}. It can do what you can do in this file, and nothing in your other files.`}
            </span>
          </li>
          <li>
            <span>Agent</span>
            <span>
              {req.client.kind === "appos" ? (
                <>Alto's own.</>
              ) : req.client.kind === "cimd" ? (
                <>
                  Published at <span className={consentPath}>{req.client.url}</span>
                </>
              ) : (
                <>Registered itself here. Alto can't check its name.</>
              )}
            </span>
          </li>
          {req.device !== undefined || !req.client.redirectHost ? (
            <li>
              <span>It says</span>
              <span>
                <strong>{req.device ?? "Nothing about itself"}</strong> (its own words: Alto can't check them)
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
            <span className={consentPath}>{req.file.path}</span>
          </li>
          {req.file.under && (
            <li>
              <span>Only</span>
              <span>
                <span className={consentPath}>/{req.file.under}</span> in the file, nothing else of it
              </span>
            </li>
          )}
        </ul>
        {req.client.redirectHost === undefined && (
          <p className={consentWarning} role="note">
            Allow it only if you started it yourself, or asked your own agent to. Anyone who sends you a code is asking to act as you.
          </p>
        )}
        {req.client.localhost && (
          <p className={consentWarning} role="note">
            This agent runs on your computer ({req.client.redirectHost}). Allow it only if you just started it yourself.
          </p>
        )}
        <div className={consentActions}>
          <button type="button" className={consentSecondary} onClick={() => answer(req, false)}>
            Deny
          </button>
          <AllowButton onClick={() => answer(req, true)} />
        </div>
        <p className={consentNote}>You can revoke it any time in the file's Share sheet or in Manage accounts.</p>
      </>
    );
  }

  return (
    <div className="consent fixed inset-0 overflow-y-auto bg-subtle grid [place-items:start_center] pt-[max(48px,var(--safe-top))] px-4 pb-[max(32px,var(--safe-bottom))] max-sm:pt-[max(16px,var(--safe-top))]">
      <main className="consent-card w-full max-w-120 grid gap-4 p-7 border border-border rounded-md bg-background [&_h1]:m-0 [&_h1]:text-[length:20px] [&_h1]:leading-[1.3] [&_h1]:font-book [&_h1]:wrap-anywhere max-sm:p-5" aria-live="polite">
        <div className="consent-brand font-book tracking-[-0.01em] text-muted-foreground">Alto</div>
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
