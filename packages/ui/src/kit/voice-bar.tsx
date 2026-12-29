import { Mic01Icon, MicOff01Icon, VolumeHighIcon, VolumeOffIcon } from "@hugeicons/core-free-icons";
import type { CSSProperties, ReactNode } from "react";
import { IconButton } from "./controls/icon-button";
import "./voice-bar.css";

/**
 * A spoken conversation that goes on while the page is used, floating over it: the microphone, who is speaking and the sound.
 * `children`: the one spoken to, an `Orb` 28px wide, which `level` (0 to 1, how loud it is) makes swell. With `onOpen` a press on
 * it goes back to the conversation. `actions`: what else can be done, before it, each an `IconButton`.
 */
export function VoiceBar({ label = "Voice", muted, silent, level = 0, actions, onMute, onSilence, onOpen, children }: { label?: string; muted: boolean; silent: boolean; level?: number; actions?: ReactNode; onMute: (muted: boolean) => void; onSilence: (silent: boolean) => void; onOpen?: () => void; children: ReactNode }) {
  const orb = { "--level": Math.min(1, Math.max(0, level)) } as CSSProperties;
  return (
    <div className="voice-bar" role="group" aria-label={label}>
      {actions && <div className="voice-part">{actions}</div>}
      <div className="voice-part">
        <IconButton swap icon={muted ? MicOff01Icon : Mic01Icon} label={muted ? "Unmute" : "Mute"} onClick={() => onMute(!muted)} />
        <span className="pill-line" />
        {onOpen ? (
          <button type="button" className="voice-orb" style={orb} aria-label="Open the conversation" onClick={onOpen}>
            {children}
          </button>
        ) : (
          <span className="voice-orb" style={orb}>{children}</span>
        )}
        <span className="pill-line" />
        <IconButton swap icon={silent ? VolumeOffIcon : VolumeHighIcon} label={silent ? "Sound on" : "Sound off"} onClick={() => onSilence(!silent)} />
      </div>
    </div>
  );
}
