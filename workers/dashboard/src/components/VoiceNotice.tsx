import { useEffect, useState } from "react";
import { closeVoiceNotice, currentVoiceNotice, onVoiceNotice } from "../lib/capabilities/voice";
import { openSettings } from "../lib/sandbox";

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
    <div className="voice-notice" role="status">
      <span>{notice}</span>
      <button type="button" onClick={open}>
        Open Settings
      </button>
      <button type="button" className="ghost" aria-label="Dismiss" onClick={() => closeVoiceNotice(true)}>
        ×
      </button>
    </div>
  );
}
