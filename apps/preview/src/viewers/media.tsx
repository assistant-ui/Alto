// Video and audio, with controls of the app's own: a sandboxed frame has no full screen, so the picture fills the page.
// A recording's track is its waveform.
import "./media.css";
import { PauseIcon, PlayIcon, VolumeHighIcon, VolumeOffIcon } from "@hugeicons/core-free-icons";
import { shortcutKey } from "alto-ui/keys";
import { IconButton, Item, Menu } from "alto-ui/kit";
import { clock, MediaTrack, usePlayer, useWave } from "alto-ui/kit/media-track";
import { useState } from "react";
import { Tools, useKeys, useUrl, useWhole, type ViewerProps } from "../viewer";

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

export default function Media(props: ViewerProps & { audio?: boolean }) {
  const { audio, onReady, onFail } = props;
  const blob = useWhole(props);
  const url = useUrl(blob);
  // A video with no picture to show, a browser's sound-only recording (.webm) or a codec it lacks: its sound still plays.
  const [noPicture, setNoPicture] = useState(false);
  const sound = audio || noPicture;
  const wave = useWave(sound ? blob : undefined);
  const { media, playing, at, length, toggle, seek, element } = usePlayer<HTMLVideoElement>();
  const [speed, setSpeed] = useState(1);
  const [muted, setMuted] = useState(false);

  const setRate = (to: number) => {
    setSpeed(to);
    if (media.current) media.current.playbackRate = to;
  };
  useKeys((e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // With Shift, a letter is no shortcut here.
    const key = e.shiftKey ? e.key : shortcutKey(e);
    if (key === " " || key === "k") return e.repeat || toggle(), true;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") return seek(at + (e.key === "ArrowRight" ? 5 : -5)), true;
    if (key === "m") return e.repeat || setMuted((m) => !m), true;
  });

  return (
    <div className={sound ? "media is-audio" : "media"}>
      {sound && <MediaTrack wave={wave} at={at} length={length} onSeek={seek} />}
      {noPicture && <p className="quiet">This browser shows no picture for this file, only its sound.</p>}
      {url && (
        <video
          {...element}
          src={url}
          playsInline
          muted={muted}
          hidden={sound}
          aria-label={props.name}
          onClick={toggle}
          onLoadedMetadata={(e) => {
            const m = e.currentTarget;
            setNoPicture(!audio && !m.videoWidth);
            onReady();
            element.onLoadedMetadata(e);
          }}
          // A file unreadable from the start can fail after its metadata too, so what tells them apart is whether it got anywhere.
          // With no length yet, the player may still be seeking to the end for one (a browser's recording), which is not playing.
          onError={(e) => {
            const what = audio ? "recording" : "video";
            if (length > 0 && e.currentTarget.currentTime > 0) onFail(`This ${what} stopped partway.`);
            else onFail(`This browser can't play this ${what}.`, "none");
          }}
        />
      )}
      {length > 0 && (
        <Tools label="Player" wide={!sound}>
          <IconButton swap icon={playing ? PauseIcon : PlayIcon} label={playing ? "Pause" : "Play"} shortcut="Space" side="top" onClick={toggle} />
          <span className="time">{clock(at)}</span>
          {!sound && <MediaTrack at={at} length={length} onSeek={seek} />}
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
