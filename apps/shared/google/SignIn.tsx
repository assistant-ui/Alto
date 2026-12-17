// Signing in to Google from an app's page, the one way for every app that reads Google (Mail, Calendar): the host's
// sign-in (liveWorker.oauth(client), with the app's client definition from clients.ts). The page never sees a code or a
// token: Google sends the code to the host, which hands it to the app's file, which redeems it and keeps the tokens.
import { appos, CloudError, type LiveWorker, type OAuthClient, type OAuthState } from "@assistant-ui/appos";
import { Button, Input } from "appos-ui";
import { useCallback, useEffect, useState } from "react";

/** How the app says what it reads. */
export interface GoogleWords {
  /** The app ("Mail"). */
  app: string;
  /** What it reads ("Gmail"). */
  service: string;
  /** The Google API to turn on for one's own client ("Gmail API"). */
  api: string;
  /** Its scope's short name ("gmail.readonly"). */
  scope: string;
  /** The person's data, in words ("your mail"). */
  yours: string;
}

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));

const LAST_TRY: Record<string, (w: GoogleWords) => string> = {
  denied: () => "Google sign-in was cancelled.",
  scope: (w) => `Google didn't give access to ${w.service}: sign in again and leave its box ticked on Google's consent screen.`,
  failed: () => "Google sign-in didn't finish. Try again.",
};

/**
 * The app's Google sign-in: where it stands (worker.oauth(client)) and the one next step. `account`: who is signed in,
 * as the app's backend says; `problem`: why the backend couldn't say (Google refused, a refresh failed), with Try again.
 * `onChange` after a step that changes it; `onSignedOut` forgets what the page kept.
 */
export function GoogleSetup({ worker, client, account, viaAccount, problem: backendProblem, words, onChange, onSignedOut }: { worker: LiveWorker; client: OAuthClient & { clientSecret: string }; account?: string; viaAccount?: boolean; problem?: string; words: GoogleWords; onChange: () => void; onSignedOut?: () => unknown }) {
  const { app, service, api, scope, yours } = words;
  const [state, setState] = useState<OAuthState<OAuthClient & { clientSecret: string }>>();
  const [stepProblem, setProblem] = useState<string>();
  const problem = stepProblem ?? backendProblem;
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const load = useCallback(() => {
    worker.oauth(client).then(setState, (e) => setProblem(errorText(e)));
  }, [worker, client]);
  useEffect(() => { if (!viaAccount) load(); }, [load, viaAccount]);
  // A step's own problem is retried by its button; a backend's, or a sign-in state that didn't load (the host away), here.
  const retry = () => {
    setProblem(undefined);
    if (!state && !viaAccount) load();
    onChange();
  };
  const problemLine = problem && (
    <p className="text-meta text-destructive">
      {problem}
      {(!stepProblem || !state) && (
        <>
          {" "}
          <button type="button" className="underline underline-offset-2" onClick={retry}>
            Try again
          </button>
        </>
      )}
    </p>
  );
  const step = (work: () => Promise<OAuthState<OAuthClient & { clientSecret: string }> | void>, after?: () => unknown) =>
    void work().then(
      async (next) => {
        setProblem(undefined);
        if (next) setState(next);
        await after?.();
        onChange();
      },
      (e) => (e instanceof CloudError && e.code === "declined" ? undefined : setProblem(errorText(e))),
    );

  if (viaAccount) return (
    <div className="py-3">
      <p>Reading {account} through appOS. Turn off {app} in Settings → App permissions.</p>
      <Button variant="ghost" onClick={onChange}>Check access</Button>
      {problemLine}
    </div>
  );
  const useConnection = async () => {
    try {
      if (await appos.permissions.request("google") === "granted") retry();
      else setProblem("Check Google in Settings → Connections and reset any denied access in App permissions. Then try again.");
    } catch (e) {
      setProblem(errorText(e));
    }
  };
  if (!state) return problem ? <div className="py-3">{problemLine}</div> : <p className="py-3 text-muted-foreground">Opening…</p>;
  if (state.status === "signed-in")
    return (
      <div className="py-3">
        <div className="flex items-center gap-2">
          <p className="flex-1">
            Reading {account ?? "your account"} ({service}, read-only).
          </p>
          <Button variant="ghost" size="sm" onClick={() => step(() => state.signOut(), onSignedOut)}>
            Disconnect
          </Button>
        </div>
        {problemLine}
      </div>
    );
  return (
    <section className="flex flex-col gap-2 py-3">
      <Button className="self-start" onClick={() => void useConnection()}>Use Google from appOS</Button>
      <p className="text-meta text-muted-foreground">{app} asks only to read {yours}.</p>
      {problemLine}
      <details open={"error" in state && !!state.error}>
        <summary>Sign in for this file only</summary>
        {fileSetup()}
      </details>
    </section>
  );

  function fileSetup() {
    if (!state || state.status === "signed-in") return null;
    if (state.status === "needs-client") return (
        <section className="flex flex-col gap-2 py-3">
          <h3 className="font-medium">Google OAuth client</h3>
          <p className="text-meta text-muted-foreground">
            In Google Cloud, enable the {api}. Set consent to External and Testing, then add yourself as a test user. Under Credentials, create a Web application OAuth client. {app} requests only {scope}.
          </p>
          <p className="text-meta text-muted-foreground">
            Authorized redirect URI
            <code className="block select-all [overflow-wrap:anywhere]">{state.redirectUri}</code>
          </p>
          <form
            className="flex flex-col gap-2 pt-4"
            onSubmit={(e) => {
              e.preventDefault();
              step(() => state.setClient({ id: id.trim(), secret: secret.trim() }));
            }}
          >
            <Input aria-label="Client ID" placeholder="Client ID" value={id} onChange={(e) => setId(e.target.value)} />
            <Input aria-label="Client secret" placeholder="Client secret" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />
            <Button type="submit" variant="secondary" disabled={!id.trim() || !secret.trim()}>
              Save client
            </Button>
          </form>
        </section>
      );
    const forget = state.forgetClient;
    return (
      <section className="flex flex-col gap-2 py-3">
        <h3 className="font-medium">Sign in to Google</h3>
        <p className="text-meta text-muted-foreground">
          {app} asks only to read {yours}. This tab goes to Google and comes back here.
        </p>
        <Button variant="secondary" className="self-start" onClick={() => step(() => state.signIn())}>
          Sign in with Google
        </Button>
        {state.error && <p className="text-meta text-muted-foreground">{LAST_TRY[state.error]?.(words) ?? LAST_TRY.failed!(words)}</p>}
        {forget && (
          <p className="text-meta">
            With your own OAuth client.{" "}
            <button type="button" className="underline underline-offset-2" onClick={() => step(() => forget())}>
              Use another
            </button>
          </p>
        )}
      </section>
    );
  }
}
