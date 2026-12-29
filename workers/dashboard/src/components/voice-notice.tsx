import { useEffect, useState } from "react";
import { closeVoiceNotice, currentVoiceNotice, onVoiceNotice } from "../runtime/capabilities/voice";
import { openSettings } from "../shell/settings/open";
import { ghostButton } from "./button";

/**
 * A bar at the top when dictation fell back to this device (no ElevenLabs key, or a refused one): the app can't say
 * why, so the shell does, with the way to Settings.
 */
export function VoiceNotice() {
  const [notice, setNotice] = useState(currentVoiceNotice);
  useEffect(() => onVoiceNotice(() => setNotice(currentVoiceNotice())), []);
  if (!notice) return null;
  const open = () => {
    closeVoiceNotice(false);
    openSettings();
  };
  return (
    <div className="voice-notice fixed left-1/2 [transform:translateX(-50%)] z-50 flex items-center gap-2 w-max max-w-[calc(100vw_-_32px)] py-2 pr-2 pl-3.5 border border-border rounded-md bg-background text-foreground text-ui [box-shadow:0_4px_16px_rgb(0_0_0_/_0.12)] top-[calc(var(--header-h)_+_8px)] [&_span]:flex-1 [&_span]:min-w-0 [&_button]:flex-none" role="status">
      <span>{notice}</span>
      <button type="button" onClick={open}>
        Open Settings
      </button>
      <button type="button" className={ghostButton} aria-label="Dismiss" onClick={() => closeVoiceNotice(true)}>
        ×
      </button>
    </div>
  );
}
