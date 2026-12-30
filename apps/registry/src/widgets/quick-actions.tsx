import { BubbleChatIcon, Call02Icon, CallEnd01Icon, Cancel01Icon, Mic01Icon, MicOff01Icon, Video01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { useEffect, useState, type CSSProperties } from "react";
import { Critter, type CritterName } from "alto-ui/kit";
import { escapes } from "alto-ui/keys";
import "./widget.css";
import "./quick-actions.css";

export type Way = "chat" | "call" | "video";
const WAYS: { way: Way; label: string; icon: IconSvgElement }[] = [
  { way: "chat", label: "Chat", icon: BubbleChatIcon },
  { way: "call", label: "Live call", icon: Call02Icon },
  { way: "video", label: "Video call", icon: Video01Icon },
];
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

export type QuickActionsProps = {
  name?: string;
  /** Where each button goes: "sms:+351…", "tel:+351…", "facetime:ana@…", or a meeting's link. Those that are there are shown, and open Messages, the phone or FaceTime. Without any, the bar only shows how a call looks. */
  contact?: Partial<Record<Way, string>>;
  critter?: CritterName;
  color?: string;
  /** Takes what was written. */
  onChat?: (text: string) => void;
  onCall?: () => void;
  onVideo?: () => void;
  onMute?: (muted: boolean) => void;
  onEnd?: () => void;
};

export default function QuickActions({ name = "Iggy", contact, critter = "orb", color, onChat, onCall, onVideo, onMute, onEnd }: QuickActionsProps) {
  const [way, setWay] = useState<Way>();
  const [seconds, setSeconds] = useState(0);
  const [level, setLevel] = useState(0);
  const [muted, setMuted] = useState(false);
  const [text, setText] = useState("");
  const calling = way === "call" || way === "video";
  useEffect(() => {
    if (!calling) return;
    setSeconds(0);
    const timer = setInterval(() => setSeconds((was) => was + 1), 1000);
    // In a real call, how loud their voice is.
    const voice = setInterval(() => setLevel(Math.random()), 170);
    return () => {
      clearInterval(timer);
      clearInterval(voice);
      setLevel(0);
    };
  }, [calling]);
  const start = (to: Way) => {
    setWay(to);
    setMuted(false);
    if (to === "call") onCall?.();
    if (to === "video") onVideo?.();
  };
  const close = () => {
    if (calling) onEnd?.();
    setText("");
    setWay(undefined);
  };
  const face = <Critter name={critter} color={color} size={way === "video" ? 112 : 30} />;

  return (
    <div className="widget quick-actions" role="group" aria-label={`Talk to ${name}`} style={{ "--level": level } as CSSProperties}>
      {way === "video" && (
        <div className="quick-actions-video">
          {face}
          <span>{name}</span>
        </div>
      )}
      <div key={way ?? "all"} className="quick-actions-bar">
        {way !== "video" && (
          <span className="quick-actions-face" title={name}>
            {face}
          </span>
        )}
        {way === "chat" ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (text.trim()) onChat?.(text.trim());
              close();
            }}
          >
            <input autoFocus value={text} placeholder={`Message ${name}`} aria-label={`Message ${name}`} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => escapes(e) && close()} />
            <button type="button" aria-label="Close" title="Close" onClick={close}>
              <HugeiconsIcon icon={Cancel01Icon} size={16} />
            </button>
          </form>
        ) : calling ? (
          <>
            <time role="timer">{clock(seconds)}</time>
            <button type="button" aria-label={muted ? "Unmute" : "Mute"} title={muted ? "Unmute" : "Mute"} aria-pressed={muted} onClick={() => (setMuted(!muted), onMute?.(!muted))}>
              <HugeiconsIcon icon={muted ? MicOff01Icon : Mic01Icon} size={18} />
            </button>
            <button type="button" aria-label="End" title="End" data-end onClick={close}>
              <HugeiconsIcon icon={CallEnd01Icon} size={18} />
            </button>
          </>
        ) : contact ? (
          WAYS.filter(({ way }) => contact[way]).map(({ way, label, icon }) => (
            <a key={way} href={contact[way]} target={contact[way]!.startsWith("http") ? "_blank" : undefined} rel="noreferrer" aria-label={label} title={label}>
              <HugeiconsIcon icon={icon} size={18} />
            </a>
          ))
        ) : (
          WAYS.map(({ way, label, icon }) => (
            <button key={way} type="button" aria-label={label} title={label} onClick={() => start(way)}>
              <HugeiconsIcon icon={icon} size={18} />
            </button>
          ))
        )}
      </div>
    </div>
  );
}
