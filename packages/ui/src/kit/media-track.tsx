// How far along a video or a sound is, and what a press on it goes to: a line, or the sound itself as a waveform.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type SyntheticEvent } from "react";
import "./media-track.css";

/** Longer recordings, in bytes, have a plain track: drawing a waveform takes the whole sound in memory. */
const MAX_WAVE = 60 * 1024 * 1024;
const BARS = 160;

/** Seconds as a player says them: 1:05, or 1:02:05. */
export function clock(seconds: number): string {
  const s = Math.floor(Number.isFinite(seconds) ? seconds : 0);
  const two = (n: number) => String(n).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

/** A `video` or an `audio` that plays: `element` is what it takes, and the rest is for its controls. `at` and `length` are in seconds, 0 until they are known. */
export function usePlayer<E extends HTMLMediaElement>() {
  const media = useRef<E>(null);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [length, setLength] = useState(0);
  // While it plays the time is read each frame: the browser's own event comes four times a second, which shows.
  useEffect(() => {
    if (!playing) return;
    let next = requestAnimationFrame(function tick() {
      if (media.current) setAt(media.current.currentTime);
      next = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(next);
  }, [playing]);
  return {
    media,
    playing,
    at,
    length,
    toggle: () => {
      const m = media.current;
      if (m) void (m.paused ? m.play().catch(() => {}) : m.pause());
    },
    seek: (to: number) => {
      const m = media.current;
      if (!m) return;
      m.currentTime = Math.min(length, Math.max(0, to));
      setAt(m.currentTime);
    },
    element: {
      ref: media,
      onLoadedMetadata: (e: SyntheticEvent<E>) => {
        const m = e.currentTarget;
        if (Number.isFinite(m.duration)) return setLength(m.duration);
        // A recording made by a browser says no length until its end has been looked for.
        m.addEventListener("seeked", () => (setLength(m.duration), (m.currentTime = 0)), { once: true });
        m.currentTime = Number.MAX_SAFE_INTEGER;
      },
      onPlay: () => setPlaying(true),
      onPause: () => setPlaying(false),
      // A new `src` on the same element stops what played with no `pause`, and starts over.
      onEmptied: () => (setPlaying(false), setAt(0), setLength(0)),
      onSeeked: (e: SyntheticEvent<E>) => setAt(e.currentTarget.currentTime),
    },
  };
}

/** Where it is in its length: a line, or with `wave` the sound itself. A press or the arrow keys go elsewhere. */
export function MediaTrack({ wave, at, length, onSeek }: { wave?: number[]; at: number; length: number; onSeek: (to: number) => void }) {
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
      className={wave ? "media-track is-wave" : "media-track"}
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
          <span className="media-track-line">
            <span style={{ scale: `${share} 1` }} />
          </span>
          <span className="media-track-knob" style={{ left: `${share * 100}%` }} />
        </>
      )}
    </div>
  );
}

/** The sound's loudness along its length, 0 to 1. None for one too long, or that can't be taken apart. */
export function useWave(blob: Blob | undefined): number[] | undefined {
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
