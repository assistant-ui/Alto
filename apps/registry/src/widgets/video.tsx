// For the Preview app (apps/preview), which opens films.
import { PauseIcon, PlayIcon, VolumeHighIcon, VolumeOffIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useRef, useState, type CSSProperties } from "react";
import { Glass } from "alto-ui/kit";
import "./widget.css";
import "./video.css";

// Big Buck Bunny, © Blender Foundation, peach.blender.org, CC BY 3.0. This copy is Wikimedia Commons'.
const SAMPLE = { title: "Big Buck Bunny", src: "https://upload.wikimedia.org/wikipedia/commons/transcoded/c/c0/Big_Buck_Bunny_4K.webm/Big_Buck_Bunny_4K.webm.480p.vp9.webm", from: 110 };
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/** `from`: where it starts, in seconds, whose picture is there before it plays. `poster`: another picture for that. */
export default function Video({ title = SAMPLE.title, src = SAMPLE.src, poster, from = src === SAMPLE.src ? SAMPLE.from : 0.01 }: { title?: string; src?: string; poster?: string; from?: number }) {
  const player = useRef<HTMLVideoElement>(null);
  const [at, setAt] = useState(0);
  const [length, setLength] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [silent, setSilent] = useState(false);
  const [failed, setFailed] = useState(false);
  const press = () => {
    const film = player.current!;
    if (playing) return film.pause();
    setStarted(true);
    void film.play().catch(() => {});
  };
  return (
    <div className="widget video" data-playing={playing || undefined}>
      <video
        ref={player}
        src={`${src}#t=${from}`}
        poster={poster}
        preload="metadata"
        playsInline
        muted={silent}
        onClick={press}
        onLoadedMetadata={(e) => setLength(e.currentTarget.duration)}
        onTimeUpdate={(e) => started && setAt(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onError={() => setFailed(true)}
      />
      <Glass live className="video-play">
        <button type="button" aria-label={playing ? "Pause" : `Play ${title}`} disabled={failed} onClick={press}>
          <HugeiconsIcon icon={playing ? PauseIcon : PlayIcon} size={24} />
        </button>
      </Glass>
      <Glass className="video-foot">
        <span className="video-title">{failed ? "This film didn't load" : started ? clock(at) : title}</span>
        {started && (
          <input
            type="range"
            aria-label="Where it is"
            aria-valuetext={`${clock(at)} of ${clock(length)}`}
            min={0}
            max={length || 1}
            step={0.1}
            value={at}
            style={{ "--part": `${(length ? at / length : 0) * 100}%` } as CSSProperties}
            onChange={(e) => {
              setAt(e.currentTarget.valueAsNumber);
              player.current!.currentTime = e.currentTarget.valueAsNumber;
            }}
          />
        )}
        <span className="video-length">{clock(length)}</span>
        <button type="button" aria-label={silent ? "Sound on" : "Sound off"} onClick={() => setSilent(!silent)}>
          <HugeiconsIcon icon={silent ? VolumeOffIcon : VolumeHighIcon} size={16} />
        </button>
      </Glass>
    </div>
  );
}
