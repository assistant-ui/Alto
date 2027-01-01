import { useRef, useState } from "react";
import { Dialog, dialogActions, useHeld } from "../../components/dialog";
import { AddKey } from "../../components/add-key";
import { AppIcon } from "../../components/app-icon";
import { addWithKey, answerConnectionPrompt, type ConnectionPrompt } from "../../account/connections/connections-account";
import { useSignIn } from "../../account/connections/use-sign-in";
import { useArmed } from "../../components/use-armed";
import { answerLeavePrompt, type LeavePrompt } from "../dbat/dbcr";
import { answerConnectPrompt, type ConnectPrompt } from "../dbat/prompts";
import { noticeLine } from "../../components/looks";
import { promptNote } from "./prompt-looks";

/**
 * "Connect Deal Notes to mcp.example.com?": an app asked for a connection to a server (alto.connections.add). The
 * person signs in at the server (when it offers that), or adds a key (components/add-key.tsx), or connects with none.
 * The key goes from Alto to the Alto cloud; the app's page never gets it. Escape or Cancel: nothing is added. So the dialog stays while
 * something is being added, and Cancel ends a sign-in that is open in its window.
 */
function ConnectionDialog({ prompt }: { prompt: ConnectionPrompt }) {
  const answered = useRef(false);
  const [busy, setBusy] = useState(false);
  const signIn = useSignIn();
  const open = signIn.phase === "open" || signIn.phase === "closed";
  /** Cancel couldn't end the sign-in, and the person knows: the next press leaves all the same. */
  const [unsure, setUnsure] = useState(false);
  const adding = busy && !open;
  const held = useHeld(adding);
  const [error, setError] = useState<string>();
  // The sign-in is at another service's host: the person says they trust the server with that account first.
  const signInHost = prompt.signIn ?? prompt.host;
  const elsewhere = signInHost !== prompt.host;
  const [trusted, setTrusted] = useState(false);
  const armed = useArmed();
  const answer = (added: { id: string } | undefined) => {
    if (answered.current) return;
    answered.current = true;
    answerConnectionPrompt(prompt.id, added);
  };
  const run = (work: () => Promise<{ id: string }>) => {
    setBusy(true);
    setUnsure(false);
    setError(undefined);
    work().then(
      (added) => answer({ id: added.id }),
      (e: unknown) => {
        setError(e instanceof Error ? e.message : String(e));
        setBusy(false);
      },
    );
  };
  const dialog = useRef<HTMLDialogElement>(null);
  const ending = open && !unsure;
  const cancel = () => {
    if (!ending) return answer(undefined);
    signIn.cancel().then(
      () => answer(undefined),
      (e: unknown) => (setUnsure(true), setError(e instanceof Error ? e.message : String(e))),
    );
  };
  return (
    <Dialog
      ref={dialog}
      busy={held}
      running={adding}
      // It stays till the sign-in is ended, to say so where that can't be done.
      onCancel={(e) => ending && (e.preventDefault(), cancel())}
      onClose={() => (ending && dialog.current?.showModal(), cancel())}
      heading={`Connect ${prompt.appName} to ${prompt.host}?`}
      icon={<AppIcon name={prompt.appName} icon={prompt.icon} appKey={prompt.appKey} />}
      description={<p>{prompt.publisher}</p>}
    >
      <p className={noticeLine}>
        Alto keeps the key or sign-in and sends it only to {prompt.host}. {prompt.appName} never sees it; it can send requests to {prompt.host} with it and read the answers.
      </p>
      {prompt.fileName && (
        <p className={noticeLine}>
          It is for {prompt.fileName}: its owner and editors use this connection through {prompt.appName}.{" "}
          {/* A server without a sign-in may need no key either. */}
          {prompt.oauth ? "They use your key or sign-in, so any cost goes to your account." : "If you add a key, they use it, so any cost goes to your account."}
        </p>
      )}
      {/* Add connection (ConnectionDialog): its actions, wrapping on a phone. A server with no sign-in may need no key either. */}
      <form
        className="connection-key flex mt-4 flex-col items-stretch justify-start gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (armed && !prompt.oauth) run(() => addWithKey(prompt.target));
        }}
      >
        {error && (
          <p className={promptNote} role="alert">
            {error}
          </p>
        )}
        {prompt.oauth && elsewhere && (
          <label className={promptNote}>
            <input type="checkbox" checked={trusted} disabled={busy} onChange={(e) => setTrusted(e.target.checked)} /> {prompt.host} signs people in at {signInHost}, another
            service. What you allow there goes to {prompt.host}. I trust {prompt.host} with my {signInHost} account.
          </label>
        )}
        {signIn.phase === "closed" && !error && <p className={promptNote} role="status">The sign-in window seems closed. If it is still open, finish there. If not, cancel and try again.</p>}
        <p className={promptNote}>You can remove it in Settings.</p>
        <div className={dialogActions}>
          <button type="button" className="ghost" disabled={held} onClick={cancel}>
            {unsure || (adding && !held) ? "Close" : "Cancel"}
          </button>
          <AddKey className="ghost" label={`Key for ${prompt.host}`} then={{ kind: "connection", target: prompt.target }} disabled={!armed || busy} onKey={(key) => run(() => addWithKey(prompt.target, key))} />
          {prompt.oauth ? (
            <button type="button" disabled={!armed || busy || (elsewhere && !trusted)} onClick={() => run(() => signIn.add(prompt.target, prompt.signIn))}>
              Sign in at {signInHost}
            </button>
          ) : (
            <button type="submit" disabled={!armed || busy}>
              Connect
            </button>
          )}
        </div>
      </form>
    </Dialog>
  );
}

/**
 * "Mail wants to sign you in": an app sends the tab to its file's host's sign-in start (liveWorker.oauth), with the file
 * the sign-in is for, on its host. Continue's click takes the tab there; Escape or Cancel: it stays.
 */
function LeaveDialog({ prompt }: { prompt: LeavePrompt }) {
  const answered = useRef(false);
  const armed = useArmed();
  const answer = (went: boolean) => {
    if (answered.current) return;
    answered.current = true;
    if (went) prompt.go();
    answerLeavePrompt(prompt.id, went);
  };
  return (
    <Dialog
      onClose={() => answer(false)}
      heading={`${prompt.appName} wants to sign you in`}
      icon={<AppIcon name={prompt.appName} icon={prompt.icon} appKey={prompt.appKey} />}
      description={<p>{prompt.publisher}</p>}
    >
      {prompt.file && (
        <p className={noticeLine} id="leave-file">
          It is for {prompt.file.name} on {prompt.file.host}.
        </p>
      )}
      <p className={noticeLine} id="leave-to">
        {prompt.to ? (
          <>
            This tab goes to <strong className="wrap-anywhere">{prompt.to}</strong>, and comes back to Alto after. Sign in there only if you know it.
          </>
        ) : (
          <>This tab goes to the sign-in page {prompt.appName} uses, and comes back to Alto after.</>
        )}
      </p>
      <div className={dialogActions}>
        <button type="button" className="ghost" autoFocus onClick={() => answer(false)}>
          Cancel
        </button>
        <button type="button" disabled={!armed} onClick={() => answer(true)}>
          Continue
        </button>
      </div>
    </Dialog>
  );
}

/**
 * "Connect home.example.com": an app needs a file on that host, and the host wants the person to sign in there, or to
 * let this Alto use their account there, before the app's own calls get a token. Continue takes the tab to the host's
 * sign-in and back here; the app tries again then. Escape or Cancel: the app's call fails as it was.
 */
function ConnectHostDialog({ prompt }: { prompt: ConnectPrompt }) {
  const answered = useRef(false);
  const armed = useArmed();
  const answer = (went: boolean) => {
    if (answered.current) return;
    answered.current = true;
    if (went) prompt.go();
    answerConnectPrompt(prompt.id, went);
  };
  return (
    <Dialog
      onClose={() => answer(false)}
      heading={`Connect ${prompt.host}`}
    >
      <p className={noticeLine}>
        {prompt.reason === "unreachable"
          ? prompt.blocked
            ? `${prompt.host} is on your local network, and your browser blocks this Alto from it: allow Local network access for this site in the browser's site settings, then Continue.`
            : `This Alto can't reach ${prompt.host} yet. If your browser asks, allow it to reach devices on your local network.`
          : prompt.reason === "login_required"
            ? `Sign in to ${prompt.host} so your apps can reach your files there.`
            : `Let this Alto use your account on ${prompt.host} so your apps can reach your files there.`}
      </p>
      {prompt.reason !== "unreachable" && <p className={noticeLine}>You go to {prompt.host} to sign in, then come back here.</p>}
      <div className={dialogActions}>
        <button type="button" className="ghost" autoFocus onClick={() => answer(false)}>
          Cancel
        </button>
        <button type="button" disabled={!armed} onClick={() => answer(true)}>
          Continue
        </button>
      </div>
    </Dialog>
  );
}

export { ConnectionDialog, LeaveDialog, ConnectHostDialog };
