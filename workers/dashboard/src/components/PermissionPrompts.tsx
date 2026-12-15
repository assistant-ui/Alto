import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppIcon } from "./AppIcon";
import {
  CAPABILITIES,
  GITHUB_WRITE_DETAIL,
  atprotoDetail,
  answerPrompt,
  dismissSetupNotice,
  PROVIDERS,
  type Prompt,
  type SetupNotice,
} from "../lib/permissions";
import { OPEN_SETTINGS } from "../lib/sandbox";
import { answerOwnerPrompt, type OwnerPrompt } from "../lib/owner-prompts";
import { answerInstallPrompt, type InstallPrompt } from "../lib/app-install";
import { answerUrlInstallPrompt, type UrlInstallPrompt } from "../lib/install-question";
import { answerNetworkPrompt, promptLayerMounted, type NetworkUpdatePrompt } from "../lib/network-question";
import { onAnyPrompt, shownPrompt, shownValue, type PromptKind } from "../lib/prompt-kinds";
import { addWithKey, addWithSignIn, answerConnectionPrompt, type ConnectionPrompt } from "../lib/connections-account";
import { gb } from "../../../cloud/blobs";
import { DEFAULT_LIMIT, type SpendLimit } from "../lib/ai-spend";
import { LimitNoticeBar, LimitPicker } from "./SpendLimit";
import { useArmed } from "./useArmed";
import { answerLeavePrompt, type LeavePrompt } from "../lib/dbcr";
import { answerConnectPrompt, type ConnectPrompt } from "../lib/dbat";

/**
 * appOS's own questions, one at a time, in src/lib/prompt-kinds.ts's order: "Riff wants to use your microphone",
 * "Set up AI", a file owner's questions, an app to install, a connection, a sign-in that leaves the tab, an update
 * that wants to reach new hosts. Then the AI spend limit's notice bar.
 */
export function PermissionPrompts() {
  // Re-rendered whenever the question on screen changes, of whatever kind (src/lib/prompt-kinds.ts keeps the order).
  useSyncExternalStore(onAnyPrompt, shownValue, shownValue);
  // The questions that wait for this layer know it is here (network-question.ts).
  useEffect(() => promptLayerMounted(), []);
  const shown = shownPrompt();
  return (
    <>
      {shown && <ShownDialog {...shown} />}
      <LimitNoticeBar />
    </>
  );
}

/** The dialog for the question on screen, by its kind. */
function ShownDialog({ kind, value }: { kind: PromptKind; value: object }) {
  switch (kind) {
    case "permission": {
      const p = value as Prompt;
      return <PromptDialog key={p.id} prompt={p} />;
    }
    case "setup":
      return <SetupDialog notice={value as SetupNotice} />;
    case "owner": {
      const p = value as OwnerPrompt;
      return <OwnerDialog key={p.id} prompt={p} />;
    }
    case "install": {
      const p = value as InstallPrompt;
      return <InstallDialog key={p.id} prompt={p} />;
    }
    case "url-install": {
      const p = value as UrlInstallPrompt;
      return <UrlInstallDialog key={p.id} prompt={p} />;
    }
    case "connection": {
      const p = value as ConnectionPrompt;
      return <ConnectionDialog key={p.id} prompt={p} />;
    }
    case "leave": {
      const p = value as LeavePrompt;
      return <LeaveDialog key={p.id} prompt={p} />;
    }
    case "connect-host": {
      const p = value as ConnectPrompt;
      return <ConnectHostDialog key={p.id} prompt={p} />;
    }
    case "network": {
      const p = value as NetworkUpdatePrompt;
      return <NetworkUpdateDialog key={p.id} prompt={p} />;
    }
  }
}

/**
 * "Connect Switchboard to mcp.example.com?": an app asked for a connection to a server (appos.connections.add). The
 * person signs in at the server (when it offers that), or types a key here, or connects with none. The key goes from
 * this dialog to the appOS cloud; the app's page never gets it. Escape or Cancel: nothing is added.
 */
function ConnectionDialog({ prompt }: { prompt: ConnectionPrompt }) {
  const ref = useRef<HTMLDialogElement>(null);
  const answered = useRef(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // The sign-in is at another service's host: the person says they trust the server with that account first.
  const signInHost = prompt.signIn ?? prompt.host;
  const elsewhere = signInHost !== prompt.host;
  const [trusted, setTrusted] = useState(false);
  const armed = useArmed();
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const answer = (added: { id: string } | undefined) => {
    if (answered.current) return;
    answered.current = true;
    answerConnectionPrompt(prompt.id, added);
  };
  const run = (work: () => Promise<{ id: string }>) => {
    setBusy(true);
    setError(undefined);
    work().then(
      (added) => answer({ id: added.id }),
      (e: unknown) => {
        setError(e instanceof Error ? e.message : String(e));
        setBusy(false);
      },
    );
  };
  const signIn = () => {
    // Opened by this click, so the browser lets it; it goes to the server's sign-in once the cloud names it.
    const popup = window.open("about:blank", "_blank", "popup,width=560,height=720");
    if (!popup) return setError("Your browser blocked the sign-in window. Allow pop-ups for appOS, then try again.");
    // The server's pages get no handle on this tab (they could send it anywhere): the answer comes back on a
    // BroadcastChannel (connections-account.ts finishSignIn), and this tab keeps its handle on the window.
    popup.opener = null;
    run(() => addWithSignIn(prompt.target, popup, prompt.signIn));
  };
  return (
    <dialog ref={ref} className="app-info permission-prompt" aria-labelledby="connection-title" onClose={() => answer(undefined)}>
      <div className="app-info-head">
        <AppIcon name={prompt.appName} icon={prompt.icon} appKey={prompt.appKey} />
        <h2 id="connection-title">
          Connect {prompt.appName} to {prompt.host}?
        </h2>
      </div>
      <p className="notice">
        appOS keeps the key or sign-in and sends it only to {prompt.host}. {prompt.appName} never sees it; it can send requests to {prompt.host} with it and read the answers.
      </p>
      {prompt.fileName && (
        <p className="notice">
          It is for {prompt.fileName}: its owner and editors use this connection through {prompt.appName}.
        </p>
      )}
      <form
        className="connection-key"
        onSubmit={(e) => {
          e.preventDefault();
          if (armed) run(() => addWithKey(prompt.target, key.trim() || undefined));
        }}
      >
        <input type="password" autoComplete="off" aria-label={`Key for ${prompt.host}`} placeholder={prompt.oauth ? "Or a key" : "Key, if it needs one"} value={key} disabled={busy} onChange={(e) => setKey(e.target.value)} />
        {error && (
          <p className="notice" role="alert">
            {error}
          </p>
        )}
        {prompt.oauth && elsewhere && (
          <label className="notice">
            <input type="checkbox" checked={trusted} disabled={busy} onChange={(e) => setTrusted(e.target.checked)} /> {prompt.host} signs people in at {signInHost}, another
            service. What you allow there goes to {prompt.host}. I trust {prompt.host} with my {signInHost} account.
          </label>
        )}
        <p className="notice">You can remove it in Settings.</p>
        <div className="app-info-actions permission-actions">
          <button type="button" className="ghost" onClick={() => answer(undefined)}>
            Cancel
          </button>
          {prompt.oauth && (
            <button type="button" disabled={!armed || busy || !!key.trim() || (elsewhere && !trusted)} onClick={signIn}>
              Sign in at {signInHost}
            </button>
          )}
          <button type="submit" className={prompt.oauth ? "ghost" : undefined} disabled={!armed || busy || (prompt.oauth && !key.trim())}>
            {key.trim() ? "Connect with key" : "Connect"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** "Draw wants to use AI. Set up AI in Settings." The app needs no code for it. */
function SetupDialog({ notice }: { notice: SetupNotice }) {
  const ref = useRef<HTMLDialogElement>(null);
  // A provider to connect: its name, where a sentence starts and inside one.
  const provider = notice.kind && PROVIDERS[notice.kind];
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const open = () => {
    dismissSetupNotice();
    window.dispatchEvent(new CustomEvent(OPEN_SETTINGS));
  };
  return (
    <dialog
      ref={ref}
      className="app-info permission-prompt"
      aria-labelledby="ai-setup-title"
      onClose={dismissSetupNotice}
    >
      <div className="app-info-head">
        <AppIcon name={notice.appName} icon={notice.icon} appKey={notice.appKey} />
        <h2 id="ai-setup-title">
          {notice.appName} wants to {provider ? provider.use : "use AI"}
        </h2>
      </div>
      <p className="notice">
        {!provider
          ? "No AI key yet. Add your AI key in Settings → AI & voice, then try again."
          : notice.signedOut
            ? `${provider.title} works through your appOS account. Sign in to appOS, connect ${provider.name} in Settings, then try again.`
            : `${provider.title} isn't connected yet. Connect it in Settings, then try again.`}
      </p>
      <div className="app-info-actions permission-actions">
        <button type="button" className="ghost" onClick={dismissSetupNotice}>
          Not now
        </button>
        <button type="button" autoFocus onClick={open}>
          {provider ? provider.connect : "Set up AI"}
        </button>
      </div>
    </dialog>
  );
}

function PromptDialog({ prompt }: { prompt: Prompt }) {
  const ref = useRef<HTMLDialogElement>(null);
  const answered = useRef(false);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const cap = CAPABILITIES[prompt.cap];
  const armed = useArmed();
  // AI: the app's daily spend limit, $5/day unless the user picks another.
  const [limit, setLimit] = useState<SpendLimit | undefined>(DEFAULT_LIMIT);
  const ai = prompt.cap === "ai";
  const answer = (grant: "granted" | "denied" | undefined) => {
    if (answered.current) return;
    answered.current = true;
    answerPrompt(prompt.id, grant, ai && grant === "granted" ? limit : undefined);
  };
  return (
    <dialog
      ref={ref}
      className="app-info permission-prompt"
      aria-labelledby="permission-title"
      // Escape: no answer; a no, and not asked again in this page till the person decides (requestPermission).
      onClose={() => answer(undefined)}
    >
      <div className="app-info-head">
        <AppIcon name={prompt.appName} icon={prompt.icon} appKey={prompt.appKey} />
        <h2 id="permission-title">
          {prompt.appName} {cap.ask}
        </h2>
      </div>
      <p className="notice">
        {prompt.cap === "github" && prompt.scopes?.includes("write") ? GITHUB_WRITE_DETAIL : prompt.cap === "atproto" && prompt.scopes ? atprotoDetail(prompt.scopes) : cap.detail}
      </p>
      {ai && <LimitPicker value={DEFAULT_LIMIT} onChange={setLimit} />}
      <p className="notice">You can change this in Settings.</p>
      <div className="app-info-actions permission-actions">
        <button type="button" className="ghost" autoFocus onClick={() => answer("denied")}>
          Don't allow
        </button>
        <button type="button" disabled={!armed || (ai && limit === undefined)} onClick={() => answer("granted")}>
          Allow
        </button>
      </div>
    </dialog>
  );
}

/**
 * appOS's question to a file's owner about that file; the app only asked. Escape or Don't allow: no, and the app may ask
 * again.
 * - "Allow connections from the open web to <file>?": anyone may then send requests to the file, at its address, its
 *   webhook URL or a URL it signed; the app decides who gets in.
 * - "Let <app> keep up to <amount> of files in <file>?": more room for its blobs, within what its host gives.
 * - "Fork <file> into your fork of <app>?": a copy of the file's data becomes a file of that app, a fork of the
 *   file's app that the person made on this device (file-fork.ts; never an app that only says it is a fork).
 */
function OwnerDialog({ prompt }: { prompt: OwnerPrompt }) {
  const ref = useRef<HTMLDialogElement>(null);
  const answered = useRef(false);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const armed = useArmed();
  const answer = (allow: boolean) => {
    if (answered.current) return;
    answered.current = true;
    answerOwnerPrompt(prompt.id, allow);
  };
  const room = prompt.storage;
  return (
    <dialog
      ref={ref}
      className="app-info permission-prompt"
      aria-labelledby="owner-prompt-title"
      onClose={() => answer(false)}
    >
      <div className="app-info-head">
        <AppIcon name={prompt.appName} icon={prompt.icon} appKey={prompt.appKey} />
        <h2 id="owner-prompt-title">
          {prompt.fork
            ? `Fork ${prompt.fileName} into your fork of ${prompt.appName}?`
            : room
              ? `Let ${prompt.appName} keep up to ${gb(room.bytes)} of files in ${prompt.fileName}?`
              : `Allow connections from the open web to ${prompt.fileName}?`}
        </h2>
      </div>
      {prompt.fork ? (
        <>
          <p className="notice">You made this fork on this device. It will read everything in {prompt.fileName}.</p>
          <p className="notice">It gets a copy. {prompt.fileName} stays as it is, and its sign-ins and the people it is shared with aren't copied.</p>
        </>
      ) : room ? (
        <>
          <p className="notice">It has room for {gb(room.has)} now.</p>
          <p className="notice">You can take it back in App info. Nothing is deleted then: {prompt.appName} can't add more until it is back under the limit.</p>
        </>
      ) : (
        <>
          <p className="notice">
            Anyone on the internet can then send requests to this file, at its address or at links {prompt.appName} makes for it.{" "}
            {prompt.appName} decides who gets in, for example with access tokens it gives out. appOS doesn't check them.
          </p>
          <p className="notice">You can close it again in App info or Files.</p>
        </>
      )}
      <div className="app-info-actions permission-actions">
        <button type="button" className="ghost" autoFocus onClick={() => answer(false)}>
          {prompt.fork ? "Cancel" : "Don't allow"}
        </button>
        <button type="button" disabled={!armed} data-owner-allow onClick={() => answer(true)}>
          {prompt.fork ? "Fork" : "Allow"}
        </button>
      </div>
    </dialog>
  );
}

/**
 * "Install an app from cdn.example?": an install link, or an agent, named a bundle's address. The address shows whole
 * in a box of its own, as text: the question's words are appOS's, never the URL's. An address appOS doesn't install
 * from (not https) gets a notice saying so instead, with the address shown the same way.
 */
function UrlInstallDialog({ prompt }: { prompt: UrlInstallPrompt }) {
  const ref = useRef<HTMLDialogElement>(null);
  const answered = useRef(false);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const armed = useArmed();
  const answer = (install: boolean) => {
    if (answered.current) return;
    answered.current = true;
    answerUrlInstallPrompt(prompt.id, install);
  };
  const who = prompt.asker === "agent" ? "An agent using appOS" : "A link";
  // A refused address may be long (a data: URL): its start is enough to know it.
  const shown = prompt.href.length > 300 ? `${prompt.href.slice(0, 300)}…` : prompt.href;
  if (!prompt.url) {
    return (
      <dialog ref={ref} className="app-info permission-prompt" aria-labelledby="url-install-title" onClose={() => answer(false)}>
        <h2 id="url-install-title">appOS didn't install this app</h2>
        <p className="notice">{who} asked appOS to install an app from this address:</p>
        <code className="install-address">{shown}</code>
        <p className="notice">appOS installs apps only from https addresses, so it didn't ask you.</p>
        <div className="app-info-actions permission-actions">
          <button type="button" autoFocus onClick={() => answer(false)}>
            OK
          </button>
        </div>
      </dialog>
    );
  }
  return (
    <dialog ref={ref} className="app-info permission-prompt" aria-labelledby="url-install-title" onClose={() => answer(false)}>
      <h2 id="url-install-title">Install an app from {prompt.url.host}?</h2>
      <p className="notice">{who} asked appOS to install the app at this address:</p>
      <code className="install-address">{prompt.url.href}</code>
      <p className="notice">Install apps only from publishers you trust. It runs in its own sandbox, apart from your other apps and their data.</p>
      <div className="app-info-actions permission-actions">
        <button type="button" className="ghost" autoFocus onClick={() => answer(false)}>
          Cancel
        </button>
        <button type="button" disabled={!armed} onClick={() => answer(true)}>
          Install and open
        </button>
      </div>
    </dialog>
  );
}

/**
 * "Install <name> from <app>?", or when that app is installed "Update <name> to <release>, from <app>?", "Open <name>
 * from <app>?" for the very bundle installed, or "<name> is already on <release> or newer" for one that isn't newer: an
 * app hands appOS a bundle (appos.install); appOS asks, never the app. Escape, Cancel or OK on that notice: nothing is
 * installed.
 */
function InstallDialog({ prompt }: { prompt: InstallPrompt }) {
  const { installed } = prompt;
  const ref = useRef<HTMLDialogElement>(null);
  const answered = useRef(false);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const armed = useArmed();
  const answer = (install: boolean) => {
    if (answered.current) return;
    answered.current = true;
    answerInstallPrompt(prompt.id, install);
  };
  return (
    <dialog ref={ref} className="app-info permission-prompt" aria-labelledby="install-title" onClose={() => answer(false)}>
      <div className="app-info-head">
        <AppIcon name={prompt.appName} icon={prompt.icon} appKey={prompt.appKey} />
        <h2 id="install-title">
          {installed?.kind === "current"
            ? `${installed.name} is already on ${installed.to} or newer`
            : installed?.kind === "open"
              ? `Open ${installed.name} from ${prompt.appName}?`
              : installed
                ? `Update ${installed.name} to ${installed.to}, from ${prompt.appName}?`
                : `Install ${prompt.name} from ${prompt.appName}?`}
        </h2>
      </div>
      <p className="notice">
        {installed?.kind === "current" ? (
          `${prompt.appName} offered ${installed.name} ${installed.to}; ${installed.from} is installed, so nothing changes.`
        ) : installed?.kind === "open" ? (
          `${installed.name} ${installed.from} is installed already, from this same bundle; nothing changes.`
        ) : (
          installed
            ? `${prompt.appName} holds this build, signed by ${installed.name}'s publisher; appOS hasn't checked what it does. It replaces ${installed.from}, keeping ${installed.name}'s data.`
            : `${prompt.appName} made or holds this app; appOS hasn't checked what it does. It runs in its own sandbox, apart from your other apps and their data.`
        )}
      </p>
      <div className="app-info-actions permission-actions">
        {installed?.kind === "current" ? (
          <button type="button" autoFocus onClick={() => answer(false)}>
            OK
          </button>
        ) : (
          <>
            <button type="button" className="ghost" autoFocus onClick={() => answer(false)}>
              Cancel
            </button>
            <button type="button" disabled={!armed} onClick={() => answer(true)}>
              {installed?.kind === "open" ? "Open" : installed ? "Update and open" : "Install and open"}
            </button>
          </>
        )}
      </div>
    </dialog>
  );
}

/**
 * "Mail wants to sign you in with Google": an app sends the tab to its relay to sign in (appos.signInRedirect). The host
 * the tab goes to shows under it, and the file the sign-in is for, on its host. A provider the shell couldn't check (signInWith) isn't named: "Mail wants to open a
 * sign-in page", with the host in a box of its own. Continue's click takes the tab there; Escape or Cancel: it stays.
 */
function LeaveDialog({ prompt }: { prompt: LeavePrompt }) {
  const ref = useRef<HTMLDialogElement>(null);
  const answered = useRef(false);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const armed = useArmed();
  const answer = (went: boolean) => {
    if (answered.current) return;
    answered.current = true;
    if (went) prompt.go();
    answerLeavePrompt(prompt.id, went);
  };
  return (
    <dialog ref={ref} className="app-info permission-prompt" aria-labelledby="leave-title" onClose={() => answer(false)}>
      <div className="app-info-head">
        <AppIcon name={prompt.appName} icon={prompt.icon} appKey={prompt.appKey} />
        <h2 id="leave-title">
          {prompt.provider ? `${prompt.appName} wants to sign you in with ${prompt.provider}` : prompt.viaHost ? `${prompt.appName} wants to sign you in` : `${prompt.appName} wants to open a sign-in page`}
        </h2>
      </div>
      {prompt.file && (
        <p className="notice" id="leave-file">
          It is for {prompt.file.name} on {prompt.file.host}.
        </p>
      )}
      {prompt.viaHost ? (
        <p className="notice">This tab goes to the sign-in page {prompt.appName} uses, and comes back to appOS after.</p>
      ) : prompt.provider ? (
        <p className="notice">This tab goes to {prompt.host} and comes back to appOS after.</p>
      ) : (
        <>
          <p className="notice">This tab goes to this site, and comes back to appOS after:</p>
          <code className="install-address">{prompt.host}</code>
        </>
      )}
      <div className="app-info-actions permission-actions">
        <button type="button" className="ghost" autoFocus onClick={() => answer(false)}>
          Cancel
        </button>
        <button type="button" disabled={!armed} onClick={() => answer(true)}>
          Continue
        </button>
      </div>
    </dialog>
  );
}

/**
 * "Connect home.example.com": an app opened a file on that host, and the host wants the person to sign in there, or to
 * let this appOS use their account there, before the app's own calls get a token. Continue takes the tab to the host's
 * sign-in and back here; the app tries again then. Escape or Cancel: the app's call fails as it was.
 */
function ConnectHostDialog({ prompt }: { prompt: ConnectPrompt }) {
  const ref = useRef<HTMLDialogElement>(null);
  const answered = useRef(false);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const armed = useArmed();
  const answer = (went: boolean) => {
    if (answered.current) return;
    answered.current = true;
    if (went) prompt.go();
    answerConnectPrompt(prompt.id, went);
  };
  return (
    <dialog ref={ref} className="app-info permission-prompt" aria-labelledby="connect-host-title" onClose={() => answer(false)}>
      <div className="app-info-head">
        <h2 id="connect-host-title">Connect {prompt.host}</h2>
      </div>
      <p className="notice">
        {prompt.reason === "unreachable"
          ? prompt.blocked
            ? `An app here opened a file on ${prompt.host}, which is on your local network. Your browser blocks this appOS from your local network: allow Local network access for this site in the browser's site settings, then Continue.`
            : `An app here opened a file on ${prompt.host}, which this appOS can't reach yet. If your browser asks, allow it to reach devices on your local network.`
          : prompt.reason === "login_required"
            ? `An app here opened a file on ${prompt.host}. Sign in there so it can reach the file.`
            : `An app here opened a file on ${prompt.host}. Let this appOS use your account there so it can reach the file.`}
      </p>
      {prompt.reason !== "unreachable" && <p className="notice">You go to {prompt.host} to sign in, then come back here.</p>}
      <div className="app-info-actions permission-actions">
        <button type="button" className="ghost" autoFocus onClick={() => answer(false)}>
          Cancel
        </button>
        <button type="button" disabled={!armed} onClick={() => answer(true)}>
          Continue
        </button>
      </div>
    </dialog>
  );
}

/**
 * "Mail's update wants to reach: api.example.com": a newer build of the app whose backend may reach hosts the
 * installed one may not (appos.network). Allow installs it; Not now (or Escape) keeps the installed build, and appOS
 * asks again the next time the app opens.
 */
function NetworkUpdateDialog({ prompt }: { prompt: NetworkUpdatePrompt }) {
  const ref = useRef<HTMLDialogElement>(null);
  const answered = useRef(false);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const armed = useArmed();
  const answer = (allow: boolean) => {
    if (answered.current) return;
    answered.current = true;
    answerNetworkPrompt(prompt.id, allow);
  };
  return (
    <dialog ref={ref} className="app-info permission-prompt" aria-labelledby="network-update-title" onClose={() => answer(false)}>
      <div className="app-info-head">
        <AppIcon name={prompt.appName} icon={prompt.icon} appKey={prompt.appKey} />
        <h2 id="network-update-title">
          {prompt.appName}'s update wants to reach: {prompt.hosts}
        </h2>
      </div>
      <p className="notice">
        With {prompt.to}, {prompt.appName}'s backend could send your data there; {prompt.from} can't. Not now keeps {prompt.from}, and appOS asks again the
        next time you open {prompt.appName}.
      </p>
      <div className="app-info-actions permission-actions">
        <button type="button" className="ghost" autoFocus onClick={() => answer(false)}>
          Not now
        </button>
        <button type="button" disabled={!armed} onClick={() => answer(true)}>
          Allow
        </button>
      </div>
    </dialog>
  );
}
