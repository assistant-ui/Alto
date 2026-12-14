// Signing in to Google from an app's page, the one way for every app that reads Google (Mail, Calendar): through the
// app's own appOS Relay (appos.relay), with the publisher's Google client or the person's own, as its LiveWorker's
// shared Google account (account.ts: googleStatus, googleClient, googleStart, googleFinish, googleDisconnect) makes it.
// The page never sees a token.
import { appos, CloudError, type LiveWorker } from "@assistant-ui/appos";
import { Button, Input } from "appos-ui";
import { useEffect, useRef, useState } from "react";
import type { GoogleStatus } from "./account";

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

/**
 * Set while the tab is away at the relay: back here, the claim frame shows even if the shell dropped `dbcr=ok`. It holds
 * when the tab left, and counts for 10 minutes, the relay's own limit for a sign-in: one abandoned at Google is over.
 */
const AWAY = "google:signin-relay";
const AWAY_MS = 10 * 60_000;
const awayNow = () => {
  const at = Number(stored.get());
  return Number.isFinite(at) && at > 0 && Date.now() - at <= AWAY_MS;
};
const stored = {
  get: () => {
    try {
      return localStorage.getItem(AWAY);
    } catch {
      return null;
    }
  },
  set: (v: string | null) => {
    try {
      if (v === null) localStorage.removeItem(AWAY);
      else localStorage.setItem(AWAY, v);
    } catch {
      // Without storage the return is told only by `dbcr` in the address.
    }
  },
};

/** How the relay sent the tab back, by the shell (dbcr=ok or dbcr_error in this page's address), read once. */
const returned = appos.relay.returned();
const returnedError = returned && "error" in returned ? returned.error : undefined;

/**
 * Sign in with Google through the app's DBCR relay (appos.relay), the one way, for the publisher's client and the person's own:
 *   1. The file makes the sign-in (googleStart: its PKCE secret and claim state stay there) before the tap, so the tap
 *      goes straight to appOS, which names the relay and takes the tab there. One Continue there, then Google.
 *   2. Google comes back to the relay, which keeps the code in its own cookie and sends the tab back here, by appOS,
 *      saying only whether it worked.
 *   3. This page frames the relay's claim page. Its Complete sign-in asks for storage access and hands the code to this
 *      origin only, with the file's state; the file redeems it (googleFinish) with its secret.
 */
function GoogleSignIn({ worker, relay, onChange }: { worker: LiveWorker; relay: string; onChange: () => void }) {
  const [round, setRound] = useState(0);
  const [claiming, setClaiming] = useState(() => (returned ? !returnedError : awayNow()));
  const [note, setNote] = useState(() =>
    returnedError === "access_denied" ? "Google sign-in was cancelled." : returnedError === "expired" ? "That sign-in ran out. Try again." : returnedError ? "Google sign-in didn't finish. Try again." : undefined,
  );
  useEffect(() => {
    // A failed return, or a flag past its time, is over: nothing is held, so nothing to claim.
    if (returnedError || !awayNow()) stored.set(null);
  }, []);
  const again = () => {
    stored.set(null);
    setClaiming(false);
    setNote(undefined);
    setRound((r) => r + 1);
  };
  return claiming ? (
    <ClaimFrame key={round} worker={worker} relay={relay} onChange={onChange} onAgain={again} />
  ) : (
    <RelayStart key={round} worker={worker} relay={relay} note={note} />
  );
}

type Start = { relay: string; authorize: string; claimState: string };

function RelayStart({ worker, relay, note: initial }: { worker: LiveWorker; relay: string; note?: string }) {
  const [start, setStart] = useState<Start>();
  const [note, setNote] = useState(initial);
  useEffect(() => {
    let live = true;
    worker.call<Start>("googleStart", relay).then(
      (s) => live && setStart(s),
      (e) => live && setNote(errorText(e)),
    );
    return () => {
      live = false;
    };
  }, [worker, relay]);
  return (
    <div className="flex flex-col gap-2 pt-2">
      <Button
        variant="secondary"
        className="self-start"
        disabled={!start}
        onClick={() => {
          if (!start) return;
          stored.set(String(Date.now()));
          appos.relay.start(start.relay, { authorize: start.authorize, claimState: start.claimState }).catch((e) => {
            stored.set(null);
            setNote(e instanceof CloudError && e.code === "declined" ? undefined : errorText(e));
          });
        }}
      >
        Sign in with Google
      </Button>
      {note && <p className="text-meta text-muted-foreground">{note}</p>}
    </div>
  );
}

function ClaimFrame({ worker, relay, onChange, onAgain }: { worker: LiveWorker; relay: string; onChange: () => void; onAgain: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [note, setNote] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    const fail = (text: string) => {
      stored.set(null);
      if (!live) return;
      setNote(text);
      setFailed(true);
    };
    appos.relay.claim(relay, frame.current!).then(
      async ({ claim_state, authorize_hash, result }) => {
        if (live) setNote("Signing in…");
        try {
          await worker.call("googleFinish", { code: result.code, state: claim_state, authorize_hash });
          stored.set(null);
          onChange();
        } catch (e) {
          fail(errorText(e));
        }
      },
      (e) => fail(e instanceof CloudError && e.code === "none" ? "No sign-in was waiting: start again." : e instanceof CloudError && e.code === "wrong_origin" ? "That sign-in was for another app." : errorText(e)),
    );
    return () => {
      live = false;
    };
  }, [worker, relay, onChange]);
  return (
    <div className="flex flex-col gap-2 pt-2">
      <iframe ref={frame} title="Complete sign-in" className="block h-12 w-full border-0" />
      {note && <p className={`text-meta ${failed ? "text-destructive" : "text-muted-foreground"}`}>{note}</p>}
      <Button variant={failed ? "secondary" : "ghost"} size="sm" className="self-start" onClick={onAgain}>
        Start over
      </Button>
    </div>
  );
}

/**
 * The app's Google account: signed in (with Disconnect), or the way to sign in, through the publisher's client or one of
 * the person's own. `onDisconnected` forgets what the page kept of the account.
 */
export function GoogleSetup({ worker, google, words, onChange, onDisconnected }: { worker: LiveWorker; google?: GoogleStatus; words: GoogleWords; onChange: () => void; onDisconnected?: () => unknown }) {
  const { app, service, api, scope, yours } = words;
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const [problem, setProblem] = useState<string>();
  const run = (work: () => Promise<unknown>) =>
    void work().then(
      () => setProblem(undefined),
      (e) => setProblem(errorText(e)),
    );
  // The app's own relay, named from its DID: where the person's own client (or a publisher's that registered no other) signs in.
  const [ownRelay, setOwnRelay] = useState<string>();
  useEffect(() => {
    let live = true;
    appos.relay.url().then(
      (u) => live && setOwnRelay(u),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);
  const relay = google?.relay ?? ownRelay;
  const redirectUri = google?.redirectUri ?? (ownRelay && `${ownRelay}/callback`);

  if (google?.noVault) return <p className="py-3">This host can't seal secrets for {app} (no vault key from its publisher, and no sealing key from the host), so it can't keep a Google sign-in here.</p>;
  const publisher = !!google?.client?.publisher;
  if (google?.account)
    return (
      <div className="flex items-center gap-2 py-3">
        <p className="flex-1">
          Reading {google.account} ({service}, read-only){publisher ? "" : ", with your own OAuth client"}.
        </p>
        <Button variant="ghost" size="sm" onClick={() => run(() => worker.call("googleDisconnect").then(() => onDisconnected?.()).then(onChange))}>
          Disconnect
        </Button>
      </div>
    );
  return (
    <div className="space-y-4 py-3">
      {!publisher && (
        <section>
          <h3 className="font-medium">1. Your own Google OAuth client</h3>
          <p className="text-meta text-muted-foreground">
            {app} reads {service} with an OAuth client from your own Google Cloud project, so {yours} goes from Google to this file and nowhere else. In Google Cloud: turn on the {api}, set up the consent screen
            (External, Testing, yourself as a test user), then Credentials → Create OAuth client ID → Web application, with this authorized redirect URI: <code className="break-all">{redirectUri ?? `(this copy of ${app} isn't on an origin appOS vouches for)`}</code>. {app} asks only for {scope}. The secret is kept sealed in this file.
          </p>
          {google?.client ? (
            <p className="pt-2 text-meta">
              Client {google.client.id.slice(0, 18)}… is set.{" "}
              <button type="button" className="underline underline-offset-2" onClick={() => run(() => worker.call("googleDisconnect").then(onChange))}>
                Use another
              </button>
            </p>
          ) : (
            <form
              className="flex flex-col gap-2 pt-2"
              onSubmit={(e) => {
                e.preventDefault();
                run(() => worker.call("googleClient", id, secret).then(onChange));
              }}
            >
              <Input aria-label="Client ID" placeholder="Client ID (…apps.googleusercontent.com)" value={id} onChange={(e) => setId(e.target.value)} />
              <Input aria-label="Client secret" placeholder="Client secret" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />
              <Button type="submit" variant="secondary" disabled={!id.trim() || !secret.trim()}>
                Save client
              </Button>
            </form>
          )}
        </section>
      )}
      {google?.client && relay && (
        <section>
          <h3 className="font-medium">{publisher ? "Sign in to Google" : "2. Sign in to Google"}</h3>
          <p className="text-meta text-muted-foreground">{app} asks only to read {yours}. This tab goes to {app}'s relay and Google, and comes back here; then one tap finishes it.</p>
          <GoogleSignIn worker={worker} relay={relay} onChange={onChange} />
        </section>
      )}
      {problem && <p className="text-meta text-destructive">{problem}</p>}
    </div>
  );
}

