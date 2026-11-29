import { useEffect, useRef, useState } from "react";
import { AppIcon } from "./AppIcon";
import {
  CAPABILITIES,
  answerPrompt,
  currentPrompt,
  currentSetupNotice,
  dismissSetupNotice,
  onPrompts,
  type Prompt,
  type SetupNotice,
} from "../lib/permissions";
import { OPEN_SETTINGS } from "../lib/sandbox";
import { answerOpenWebPrompt, currentOpenWebPrompt, onOpenWebPrompts, type OpenWebPrompt } from "../lib/open-web";
import { DEFAULT_LIMIT, type SpendLimit } from "../lib/ai-spend";
import { LimitNoticeBar, LimitPicker } from "./SpendLimit";

/**
 * The shell's own permission prompt: "Riff wants to use your microphone". One
 * at a time. Then, if an app's AI call found no provider, "Set up AI". Then a
 * file's owner opening it to the open web (src/lib/open-web.ts).
 */
export function PermissionPrompts() {
  const [prompt, setPrompt] = useState<Prompt | undefined>(currentPrompt);
  const [setup, setSetup] = useState<SetupNotice | undefined>(currentSetupNotice);
  const [web, setWeb] = useState<OpenWebPrompt | undefined>(currentOpenWebPrompt);
  useEffect(
    () =>
      onPrompts(() => {
        setPrompt(currentPrompt());
        setSetup(currentSetupNotice());
      }),
    [],
  );
  useEffect(() => onOpenWebPrompts(() => setWeb(currentOpenWebPrompt())), []);
  return (
    <>
      {prompt ? <PromptDialog key={prompt.id} prompt={prompt} /> : setup ? <SetupDialog notice={setup} /> : web ? <OpenWebDialog key={web.id} prompt={web} /> : null}
      <LimitNoticeBar />
    </>
  );
}

/** "Draw wants to use AI. Set up AI in Settings." The app needs no code for it. */
function SetupDialog({ notice }: { notice: SetupNotice }) {
  const ref = useRef<HTMLDialogElement>(null);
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
      data-testid="ai-setup-prompt"
      onClose={dismissSetupNotice}
    >
      <div className="app-info-head">
        <AppIcon name={notice.appName} icon={notice.icon} appKey={notice.appKey} />
        <h2 id="ai-setup-title">{notice.appName} wants to use AI</h2>
      </div>
      <p className="notice">No AI key yet. Add your AI key in Settings → AI & voice, then try again.</p>
      <div className="app-info-actions permission-actions">
        <button type="button" className="ghost" onClick={dismissSetupNotice}>
          Not now
        </button>
        <button type="button" autoFocus onClick={open}>
          Set up AI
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
      <p className="notice">{cap.detail}</p>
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
 * "Allow connections from the open web to <file>?": appOS asks, never the app. Anyone may then send requests to the
 * file, at its address, its webhook URL or a URL it signed; the app decides who gets in. Escape or Don't allow: closed,
 * and the app may ask again.
 */
function OpenWebDialog({ prompt }: { prompt: OpenWebPrompt }) {
  const ref = useRef<HTMLDialogElement>(null);
  const answered = useRef(false);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const answer = (allow: boolean) => {
    if (answered.current) return;
    answered.current = true;
    answerOpenWebPrompt(prompt.id, allow);
  };
  return (
    <dialog ref={ref} className="app-info permission-prompt" aria-labelledby="open-web-title" data-testid="open-web-prompt" onClose={() => answer(false)}>
      <div className="app-info-head">
        <AppIcon name={prompt.appName} icon={prompt.icon} appKey={prompt.appKey} />
        <h2 id="open-web-title">Allow connections from the open web to {prompt.fileName}?</h2>
      </div>
      <p className="notice">
        Anyone on the internet can then send requests to this file, at its address or at links {prompt.appName} makes for it.{" "}
        {prompt.appName} decides who gets in, for example with access tokens it gives out. appOS doesn't check them.
      </p>
      <p className="notice">You can close it again in App info or Files.</p>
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
