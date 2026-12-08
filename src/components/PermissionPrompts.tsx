import { useEffect, useRef, useState } from "react";
import { AppIcon } from "./AppIcon";
import {
  CAPABILITIES,
  GITHUB_WRITE_DETAIL,
  answerPrompt,
  currentPrompt,
  currentSetupNotice,
  dismissSetupNotice,
  onPrompts,
  type Prompt,
  type SetupNotice,
} from "../lib/permissions";
import { OPEN_SETTINGS } from "../lib/sandbox";
import { startAtprotoConnect } from "../lib/atproto-account";
import { answerOwnerPrompt, currentOwnerPrompt, onOwnerPrompts, type OwnerPrompt } from "../lib/owner-prompts";
import { answerInstallPrompt, currentInstallPrompt, onInstallPrompts, type InstallPrompt } from "../lib/app-install";
import { gb } from "../../cloud/blobs";
import { DEFAULT_LIMIT, type SpendLimit } from "../lib/ai-spend";
import { LimitNoticeBar, LimitPicker } from "./SpendLimit";

/**
 * The shell's own permission prompt: "Riff wants to use your microphone". One
 * at a time. Then, if an app's AI call found no provider, "Set up AI". Then a
 * file's owner's own questions about it (src/lib/owner-prompts.ts). Then an app
 * handing appOS an app to install (src/lib/app-install.ts).
 */
export function PermissionPrompts() {
  const [prompt, setPrompt] = useState<Prompt | undefined>(currentPrompt);
  const [setup, setSetup] = useState<SetupNotice | undefined>(currentSetupNotice);
  const [owner, setOwner] = useState<OwnerPrompt | undefined>(currentOwnerPrompt);
  useEffect(
    () =>
      onPrompts(() => {
        setPrompt(currentPrompt());
        setSetup(currentSetupNotice());
      }),
    [],
  );
  useEffect(() => onOwnerPrompts(() => setOwner(currentOwnerPrompt())), []);
  const [install, setInstall] = useState<InstallPrompt | undefined>(currentInstallPrompt);
  useEffect(() => onInstallPrompts(() => setInstall(currentInstallPrompt())), []);
  return (
    <>
      {prompt ? <PromptDialog key={prompt.id} prompt={prompt} /> : setup ? <SetupDialog notice={setup} /> : owner ? <OwnerDialog key={owner.id} prompt={owner} /> : install ? <InstallDialog key={install.id} prompt={install} /> : null}
      <LimitNoticeBar />
    </>
  );
}

/** What the setup notice says for each thing to set up: its title, its words, and its button. */
function setupWords(notice: SetupNotice): { title: string; body: string; action: string } {
  if (notice.kind === "github") {
    return {
      title: "your GitHub",
      body: notice.signedOut
        ? "GitHub works through your appOS account. Sign in to appOS, connect GitHub in Settings → GitHub, then try again."
        : "GitHub isn't connected yet. Connect it in Settings → GitHub, then try again.",
      action: "Connect GitHub",
    };
  }
  if (notice.kind === "atproto") {
    return {
      title: "your Atmosphere account",
      body: notice.signedOut
        ? "Your Atmosphere account works through your appOS account. Sign in to appOS, connect it in Settings → Atmosphere, then try again."
        : notice.more
          ? "Your Atmosphere account needs to allow more for this app. Connect it again in Settings → Atmosphere, then try again."
          : "Your Atmosphere account isn't connected yet. Connect it in Settings → Atmosphere, then try again.",
      action: notice.more ? "Connect again" : "Connect",
    };
  }
  return { title: "AI", body: "No AI key yet. Add your AI key in Settings → AI & voice, then try again.", action: "Set up AI" };
}

/** "Draw wants to use AI. Set up AI in Settings." The app needs no code for it. */
function SetupDialog({ notice }: { notice: SetupNotice }) {
  const ref = useRef<HTMLDialogElement>(null);
  const words = setupWords(notice);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const open = () => {
    dismissSetupNotice();
    // Connected, but the sign-in doesn't allow what the person just allowed: sign in again at once, asking for every
    // allowed app's needs (the PDS sends the browser back to Settings). Anything else is set up in Settings.
    if (notice.kind === "atproto" && notice.more) void startAtprotoConnect().catch(() => window.dispatchEvent(new CustomEvent(OPEN_SETTINGS)));
    else window.dispatchEvent(new CustomEvent(OPEN_SETTINGS));
  };
  return (
    <dialog
      ref={ref}
      className="app-info permission-prompt"
      aria-labelledby="ai-setup-title"
      data-testid="ai-setup-prompt"
      onClose={dismissSetupNotice}
    >
      <div className="app-info-head">
        <AppIcon name={notice.appName} icon={notice.icon} appKey={notice.appKey} />
        <h2 id="ai-setup-title">
          {notice.appName} wants to use {words.title}
        </h2>
      </div>
      <p className="notice">{words.body}</p>
      <div className="app-info-actions permission-actions">
        <button type="button" className="ghost" onClick={dismissSetupNotice}>
          Not now
        </button>
        <button type="button" autoFocus onClick={open}>
          {words.action}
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
      data-testid="permission-prompt"
      // Escape: no answer yet; it asks again next time.
      onClose={() => answer(undefined)}
    >
      <div className="app-info-head">
        <AppIcon name={prompt.appName} icon={prompt.icon} appKey={prompt.appKey} />
        <h2 id="permission-title">
          {prompt.appName} {cap.ask}
        </h2>
      </div>
      <p className="notice">{prompt.cap === "github" && prompt.scopes?.includes("write") ? GITHUB_WRITE_DETAIL : cap.detail}</p>
      {ai && <LimitPicker value={DEFAULT_LIMIT} onChange={setLimit} />}
      <p className="notice">You can change this in Settings.</p>
      <div className="app-info-actions permission-actions">
        <button type="button" className="ghost" onClick={() => answer("denied")}>
          Don't allow
        </button>
        <button type="button" autoFocus disabled={ai && limit === undefined} onClick={() => answer("granted")}>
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
 */
function OwnerDialog({ prompt }: { prompt: OwnerPrompt }) {
  const ref = useRef<HTMLDialogElement>(null);
  const answered = useRef(false);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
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
      data-testid={room ? "storage-prompt" : "open-web-prompt"}
      onClose={() => answer(false)}
    >
      <div className="app-info-head">
        <AppIcon name={prompt.appName} icon={prompt.icon} appKey={prompt.appKey} />
        <h2 id="owner-prompt-title">
          {room ? `Let ${prompt.appName} keep up to ${gb(room.bytes)} of files in ${prompt.fileName}?` : `Allow connections from the open web to ${prompt.fileName}?`}
        </h2>
      </div>
      {room ? (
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
        <button type="button" className="ghost" onClick={() => answer(false)}>
          Don't allow
        </button>
        <button type="button" onClick={() => answer(true)}>
          Allow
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
  const answer = (install: boolean) => {
    if (answered.current) return;
    answered.current = true;
    answerInstallPrompt(prompt.id, install);
  };
  return (
    <dialog ref={ref} className="app-info permission-prompt" aria-labelledby="install-title" data-testid="install-prompt" onClose={() => answer(false)}>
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
          <>
            {installed
              ? `${prompt.appName} holds this build, signed by ${installed.name}'s publisher; appOS hasn't checked what it does. It replaces ${installed.from}, keeping ${installed.name}'s data`
              : `${prompt.appName} made or holds this app; appOS hasn't checked what it does. It runs in its own sandbox, apart from your other apps and their data`}
            {prompt.network === "none" ? ", and it can't reach the network." : ". It can reach the network."}
          </>
        )}
      </p>
      <div className="app-info-actions permission-actions">
        {installed?.kind === "current" ? (
          <button type="button" autoFocus onClick={() => answer(false)}>
            OK
          </button>
        ) : (
          <>
            <button type="button" className="ghost" onClick={() => answer(false)}>
              Cancel
            </button>
            <button type="button" autoFocus onClick={() => answer(true)}>
              {installed?.kind === "open" ? "Open" : installed ? "Update and open" : "Install and open"}
            </button>
          </>
        )}
      </div>
    </dialog>
  );
}
