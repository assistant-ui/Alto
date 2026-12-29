import { PauseIcon, PlayIcon } from "@hugeicons/core-free-icons";
import { IconButton } from "alto-ui/kit";
import { clock, MediaTrack } from "alto-ui/kit/media-track";
import { useEffect, useState } from "react";

const LENGTH = 95;
// In an app, useWave has it from the sound's file.
const WAVE = Array.from({ length: 80 }, (_, i) => 0.15 + 0.8 * Math.abs(Math.sin(i / 6) * Math.sin(i * 1.9)));

export default function Playing() {
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(32);
  // In an app, usePlayer has these from its video or audio.
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => setAt((s) => (s >= LENGTH ? 0 : s + 0.1)), 100);
    return () => clearInterval(timer);
  }, [playing]);
  const seek = (to: number) => setAt(Math.min(LENGTH, Math.max(0, to)));
  return (
    <div style={{ display: "grid", gap: 20, width: "min(360px, 100%)" }}>
      <div style={{ display: "flex", ["--wave" as string]: "64px" }}>
        <MediaTrack wave={WAVE} at={at} length={LENGTH} onSeek={seek} />
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, fontVariantNumeric: "tabular-nums" }}>
        <IconButton swap icon={playing ? PauseIcon : PlayIcon} label={playing ? "Pause" : "Play"} side="top" onClick={() => setPlaying(!playing)} />
        <MediaTrack at={at} length={LENGTH} onSeek={seek} />
        <span>
          {clock(at)} / {clock(LENGTH)}
        </span>
      </div>
    </div>
  );
}
