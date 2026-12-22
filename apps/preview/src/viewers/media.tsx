// Video and audio, with controls of the app's own: a sandboxed frame has no full screen, so the picture fills the page.
// A recording's track is its waveform.
import { PauseIcon, PlayIcon, VolumeHighIcon, VolumeOffIcon } from "@hugeicons/core-free-icons";
import { IconButton, Item, Menu } from "alto-ui/kit";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Tools, useKeys, useUrl, useWhole, type ViewerProps } from "../viewer";

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
/** Longer recordings, in bytes, have a plain track: drawing a waveform takes the whole sound in memory. */
const MAX_WAVE = 60 * 1024 * 1024;
const BARS = 160;

function clock(seconds: number): string {
  const s = Math.floor(Number.isFinite(seconds) ? seconds : 0);
  const two = (n: number) => String(n).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

export default function Media(props: ViewerProps & { audio?: boolean }) {
  const { audio, reader, onReady, onFail } = props;
  const blob = useWhole(props);
  const url = useUrl(blob);
  const wave = useWave(audio ? blob : undefined);
  const media = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [length, setLength] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [muted, setMuted] = useState(false);

  // While it plays the time is read each frame: the browser's own event comes four times a second, which shows.
  useEffect(() => {
    if (!playing) return;
    let next = requestAnimationFrame(function tick() {
      if (media.current) setAt(media.current.currentTime);
      next = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(next);
  }, [playing]);

  const toggle = () => {
    const m = media.current;
    if (m) void (m.paused ? m.play().catch(() => {}) : m.pause());
  };
  const seek = (to: number) => {
    const m = media.current;
    if (!m) return;
    m.currentTime = Math.min(length, Math.max(0, to));
    setAt(m.currentTime);
  };
  const setRate = (to: number) => {
    setSpeed(to);
    if (media.current) media.current.playbackRate = to;
  };
  useKeys((e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === " " || e.key === "k") return toggle(), true;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") return seek(at + (e.key === "ArrowRight" ? 5 : -5)), true;
    if (e.key === "m") return setMuted((m) => !m), true;
  });

  return (
    <div className={audio ? "media is-audio" : "media"}>
      {audio && <Track wave={wave} at={at} length={length} onSeek={seek} />}
      {url && (
        <video
          ref={media}
          src={url}
          playsInline
          muted={muted}
          hidden={audio}
          aria-label={reader.original.name}
          onClick={toggle}
          onLoadedMetadata={(e) => {
            const m = e.currentTarget;
            if (!audio && !m.videoWidth) return onFail("This browser can't play this video.");
            onReady();
            if (Number.isFinite(m.duration)) return setLength(m.duration);
            // A recording made by a browser says no length until its end has been looked for.
            m.addEventListener("seeked", () => (setLength(m.duration), (m.currentTime = 0)), { once: true });
            m.currentTime = Number.MAX_SAFE_INTEGER;
          }}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onSeeked={(e) => setAt(e.currentTarget.currentTime)}
          onError={() => onFail(`This browser can't play this ${audio ? "recording" : "video"}.`)}
        />
      )}
      {length > 0 && (
        <Tools label="Player" wide={!audio}>
          <IconButton swap icon={playing ? PauseIcon : PlayIcon} label={playing ? "Pause" : "Play"} shortcut="Space" side="top" onClick={toggle} />
          <span className="time">{clock(at)}</span>
          {!audio && <Track at={at} length={length} onSeek={seek} />}
          <span className="time is-end">{clock(length)}</span>
          <Menu side="top" align="end" tip="Speed" label="Speed" trigger={<button type="button" className="tb zoom">{speed}×</button>}>
            {SPEEDS.map((s) => (
              <Item key={s} checked={s === speed} onSelect={() => setRate(s)}>
                {s}×
              </Item>
            ))}
          </Menu>
          <IconButton swap icon={muted ? VolumeOffIcon : VolumeHighIcon} label={muted ? "Unmute" : "Mute"} shortcut="M" side="top" onClick={() => setMuted((m) => !m)} />
        </Tools>
      )}
    </div>
  );
}

/** Where it is in its length: a line, or with `wave` the sound itself. A press or the arrow keys go elsewhere. */
function Track({ wave, at, length, onSeek }: { wave?: number[]; at: number; length: number; onSeek: (to: number) => void }) {
  const share = length ? at / length : 0;
  const go = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    onSeek(((e.clientX - box.left) / box.width) * length);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const to = { ArrowRight: at + 5, ArrowUp: at + 5, ArrowLeft: at - 5, ArrowDown: at - 5, Home: 0, End: length }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    onSeek(to);
  };
  return (
    <div
      className={wave ? "track is-wave" : "track"}
      role="slider"
      tabIndex={0}
      aria-label="Time"
      aria-valuemin={0}
      aria-valuemax={Math.round(length)}
      aria-valuenow={Math.round(at)}
      aria-valuetext={`${clock(at)} of ${clock(length)}`}
      onKeyDown={onKeyDown}
      onPointerDown={(e) => (e.currentTarget.setPointerCapture(e.pointerId), go(e))}
      onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && go(e)}
    >
      {wave ? (
        wave.map((h, i) => <span key={i} data-past={(i + 0.5) / wave.length <= share || undefined} style={{ height: `${Math.max(3, h * 100)}%` }} />)
      ) : (
        <>
          <span className="track-line">
            <span style={{ scale: `${share} 1` }} />
          </span>
          <span className="track-knob" style={{ left: `${share * 100}%` }} />
        </>
      )}
    </div>
  );
}

/** The sound's loudness along its length, 0 to 1. None for one too long, or that can't be taken apart. */
function useWave(blob: Blob | undefined): number[] | undefined {
  const [wave, setWave] = useState<number[]>();
  useEffect(() => {
    if (!blob || blob.size > MAX_WAVE) return;
    let here = true;
    const context = new OfflineAudioContext(1, 1, 8000);
    void blob
      .arrayBuffer()
      .then((b) => context.decodeAudioData(b))
      .then((sound) => {
        const samples = sound.getChannelData(0);
        const step = Math.max(1, Math.floor(samples.length / BARS));
        const loud = Array.from({ length: BARS }, (_, i) => {
          let sum = 0;
          for (let n = i * step; n < Math.min(samples.length, (i + 1) * step); n++) sum += samples[n]! ** 2;
          return Math.sqrt(sum / step);
        });
        const most = Math.max(...loud) || 1;
        if (here) setWave(loud.map((l) => l / most));
      })
      .catch(() => {});
    return () => void (here = false);
  }, [blob]);
  return wave;
}
