import { useEffect, useLayoutEffect, useRef, useState } from "react";

/** How long the pointer rests on a playing video before its bar leaves. A mouse that goes off the video takes it at once. */
const REST_MS = 1200;

/** Seconds as m:ss. */
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

type Phone = HTMLVideoElement & { webkitEnterFullscreen?: () => void };
const ON_PHONE = typeof HTMLVideoElement !== "undefined" && "webkitEnterFullscreen" in HTMLVideoElement.prototype && !document.documentElement.requestFullscreen;

/** Whether `video` is in the browser's small window, over every other. */
export const inWindow = (video: Element | null) => !!video && document.pictureInPictureElement === video;

/**
 * Its player is gone (the page changed, the dialog closed), and its small window goes on: it stays in the document, out
 * of sight, until that closes. Moved whole where the browser can (moveBefore): taking it out may close the window.
 */
function outlive(video: HTMLVideoElement) {
  const body = document.body as HTMLElement & { moveBefore?: (node: Node, before: Node | null) => void };
  video.hidden = true;
  if (body.moveBefore) body.moveBefore(video, null);
  else body.append(video);
  video.addEventListener("leavepictureinpicture", () => video.remove(), { once: true });
}

/**
 * How Alto's own video player works, as ../../explore/film.tsx draws it in Help's dialog (alto-video.tsx), Explore's first card
 * and Welcome. It plays as it is drawn: the press that opened it lets it play with its sound. Playing, it has a
 * bar, there while the pointer moved a moment ago (not `resting`) or the keyboard is in it. Paused,
 * one round Play is in the middle. What isn't there is to be inert.
 */
export function useFilm() {
  const player = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const play = useRef<HTMLButtonElement>(null);
  // Playing until it says otherwise, so Play never shows for a moment before the video starts.
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [speed, setSpeed] = useState(1);
  /** What it goes back to from no sound at all. */
  const loud = useRef(1);
  const [full, setFull] = useState(false);
  /** It is in a small window of its own. */
  const [small, setSmall] = useState(false);
  const [at, setAt] = useState(0);
  const [length, setLength] = useState(0);
  const [resting, setResting] = useState(false);
  const rest = useRef<ReturnType<typeof setTimeout>>(undefined);

  const stir = () => {
    setResting(false);
    clearTimeout(rest.current);
    rest.current = setTimeout(() => setResting(true), REST_MS);
  };
  const leave = () => {
    clearTimeout(rest.current);
    setResting(true);
  };
  useEffect(() => () => clearTimeout(rest.current), []);

  // It starts by itself; where the browser won't let it, it waits under Play. One left in its small window ends as this one starts.
  useEffect(() => {
    const other = document.pictureInPictureElement as HTMLVideoElement | null;
    if (!other) return;
    // Leaving the window alone doesn't stop it.
    other.pause();
    void document.exitPictureInPicture().catch(() => {});
  }, []);
  useEffect(() => void video.current?.play().catch(() => setPlaying(false)), []);

  // As it plays or pauses, the keyboard goes from what leaves to what comes: to Play in the middle, or to the bar's first
  // button. On a control that stays it stays too, and once the player is there, wherever else on the page it is.
  const began = useRef(false);
  useEffect(() => {
    const now = document.activeElement;
    const inside = player.current?.contains(now);
    if (inside ? !now!.closest("[inert]") : began.current && now && now !== document.body) return;
    began.current = true;
    (playing ? bar.current?.querySelector("button") : play.current)?.focus({ preventScroll: true });
  }, [playing]);

  // While it plays the scrubber moves with the picture, a frame at a time (timeupdate comes four times a second).
  useEffect(() => {
    if (!playing) return;
    let frame = requestAnimationFrame(function tick() {
      setAt(video.current?.currentTime ?? 0);
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  useEffect(() => {
    const changed = () => setFull(document.fullscreenElement === player.current);
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);

  useLayoutEffect(() => {
    const v = video.current!;
    // One the browser has already may say its length before React listens.
    if (v.duration) setLength(v.duration);
    const changed = () => setSmall(inWindow(v));
    v.addEventListener("enterpictureinpicture", changed);
    v.addEventListener("leavepictureinpicture", changed);
    return () => {
      v.removeEventListener("enterpictureinpicture", changed);
      v.removeEventListener("leavepictureinpicture", changed);
      if (inWindow(v)) outlive(v);
    };
  }, []);

  const toggle = () => {
    const v = video.current;
    if (v?.paused) void v.play().catch(() => {});
    else v?.pause();
  };
  const seek = (t: number) => {
    if (video.current) video.current.currentTime = t;
    setAt(t);
  };
  const mute = () => {
    const v = video.current;
    if (!v) return;
    v.muted = !(v.muted || !v.volume);
    if (!v.muted && !v.volume) v.volume = loud.current;
  };
  /** From 0 to 1. An iPhone leaves it to its own buttons. */
  const turnTo = (to: number) => {
    const v = video.current;
    if (!v) return;
    v.volume = to;
    v.muted = !to;
    if (to) loud.current = to;
  };
  const goAt = (to: number) => {
    if (video.current) video.current.playbackRate = to;
  };
  /** Undefined where the page may not fill the screen, as in an app's frame. An iPhone fills it with a video alone, in its own player. */
  const fullScreen = document.fullscreenEnabled
    ? () => void (document.fullscreenElement ? document.exitFullscreen() : player.current?.requestFullscreen())?.catch(() => {})
    : ON_PHONE
      ? () => (video.current as Phone | null)?.webkitEnterFullscreen?.()
      : undefined;

  /** Undefined where the browser has no such window for a page to open. */
  const smallWindow = document.pictureInPictureEnabled
    ? () => {
        const v = video.current;
        if (inWindow(v)) return void document.exitPictureInPicture().catch(() => {});
        void v?.requestPictureInPicture().then(() => document.fullscreenElement && document.exitFullscreen()).catch(() => {});
      }
    : undefined;

  return {
    playing, volume: muted ? 0 : volume, speed, full, small, at, length, bar, play, toggle, seek, mute, turnTo, goAt, fullScreen, smallWindow,
    /** For the element around the video and its controls, which is what fills the screen. */
    playerProps: {
      ref: player,
      "data-playing": playing || undefined,
      "data-resting": resting || undefined,
      onPointerMove: stir,
      onPointerLeave: (e: { pointerType: string }) => void (e.pointerType === "mouse" && leave()),
    },
    videoProps: {
      ref: video,
      playsInline: true,
      onClick: toggle,
      onPlay: () => {
        setPlaying(true);
        stir();
      },
      onPause: () => setPlaying(false),
      onDurationChange: (e: { currentTarget: HTMLVideoElement }) => setLength(e.currentTarget.duration),
      onTimeUpdate: (e: { currentTarget: HTMLVideoElement }) => setAt(e.currentTarget.currentTime),
      onRateChange: (e: { currentTarget: HTMLVideoElement }) => setSpeed(e.currentTarget.playbackRate),
      onVolumeChange: (e: { currentTarget: HTMLVideoElement }) => {
        setMuted(e.currentTarget.muted);
        setVolume(e.currentTarget.volume);
      },
    },
  };
}
