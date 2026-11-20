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

/**
 * The shell's own permission prompt: "Riff wants to use your microphone". One
 * at a time. Then, if an app's AI call found no provider, "Set up AI".
 */
export function PermissionPrompts() {
  const [prompt, setPrompt] = useState<Prompt | undefined>(currentPrompt);
  const [setup, setSetup] = useState<SetupNotice | undefined>(currentSetupNotice);
  useEffect(
    () =>
      onPrompts(() => {
        setPrompt(currentPrompt());
        setSetup(currentSetupNotice());
      }),
    [],
  );
  if (prompt) return <PromptDialog key={prompt.id} prompt={prompt} />;
  return setup ? <SetupDialog notice={setup} /> : null;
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
      <p className="notice">No AI is set up yet. Add a provider in Settings → AI & voice, then try again.</p>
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
  const answer = (grant: "granted" | "denied" | undefined) => {
    if (answered.current) return;
    answered.current = true;
    answerPrompt(prompt.id, grant);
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
      <p className="notice">You can change this in Settings.</p>
      <div className="app-info-actions permission-actions">
        <button type="button" className="ghost" onClick={() => answer("denied")}>
          Don't allow
        </button>
        <button type="button" autoFocus onClick={() => answer("granted")}>
          Allow
        </button>
      </div>
    </dialog>
  );
}
