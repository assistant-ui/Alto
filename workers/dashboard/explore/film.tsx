// Alto's own video player, in Explore's first card (./featured.tsx), in Welcome (../src/shell/home/welcome-film.tsx) and in Help's dialog (../src/components/alto-video.tsx), drawn in the
// kit's glass, as Explore is also a page of its own and an app, which have none of the shell's styles.
import { ArrowExpand01Icon, ArrowShrink01Icon, DashboardSpeed01Icon, Download01Icon, MoreHorizontalIcon, PauseIcon, PictureInPictureExitIcon, PictureInPictureOnIcon, PlayIcon, VolumeHighIcon, VolumeLowIcon, VolumeMute02Icon } from "@hugeicons/core-free-icons";
import { IconButton, Item, Menu, Sub } from "alto-ui/kit";
import { Glass } from "alto-ui/kit/glass";
import { Icon } from "alto-ui/kit/icons";
import type { CSSProperties } from "react";
import { clock, useFilm } from "../src/components/use-film";
import "./film.css";

/** Its icon, over the first picture too, where the whole card is what is pressed. */
export const PlayGlass = () => <Icon name={PlayIcon} size={24} />;

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

/** A line with a thumb, inked up to where it is. */
function Line({ label, says, className, value, max, onChange }: { label: string; says: string; className?: string; value: number; max: number; onChange: (to: number) => void }) {
  return <input type="range" className={className} aria-label={label} aria-valuetext={says} min={0} max={max} step="any" value={value} style={{ "--at": `${(value / max) * 100}%` } as CSSProperties} onChange={(e) => onChange(Number(e.target.value))} />;
}

/** Saves the video. From the Explore app, which is on another address, the browser opens it in a tab. */
function download(src: string, name: string) {
  Object.assign(document.createElement("a"), { href: src, download: name, target: "_blank", rel: "noreferrer" }).click();
}

/** `name`: the file it is downloaded as. */
export function Film({ src, poster, label, name }: { src: string; poster: string; label: string; name: string }) {
  const { playing, volume, speed, full, small, at, length, bar, play, toggle, seek, mute, turnTo, goAt, fullScreen, smallWindow, playerProps, videoProps } = useFilm();
  /** A place in the video as the time it takes to get there at this speed. */
  const time = (s: number) => clock(s / speed);
  return (
    // The arrow keys are the scrubber's here, not the cards'.
    <div className="film" {...playerProps} onKeyDown={(e) => /^(Arrow|Home$|End$)/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey && e.stopPropagation()}>
      <video src={src} poster={poster} aria-label={label} {...videoProps} />
      <div className="film-over film-play" inert={playing}>
        <Glass className="film-glass film-round">
          <button ref={play} type="button" aria-label="Play" onClick={toggle}>
            <PlayGlass />
          </button>
        </Glass>
      </div>
      <div ref={bar} className="film-over film-foot">
        <Glass className="film-glass film-bar">
          <IconButton icon={playing ? PauseIcon : PlayIcon} swap label={playing ? "Pause" : "Play"} side="top" onClick={toggle} />
          <span>{time(at)}</span>
          <Line label="Seek" says={`${time(at)} of ${time(length)}`} value={at} max={length || 1} onChange={seek} />
          <span className="film-length">{time(length)}</span>
          <IconButton icon={!volume ? VolumeMute02Icon : volume < 0.5 ? VolumeLowIcon : VolumeHighIcon} swap label={volume ? "Mute" : "Unmute"} side="top" onClick={mute} />
          <Line label="Volume" says={`${Math.round(volume * 100)}%`} className="film-volume" value={volume} max={1} onChange={turnTo} />
          <Menu tip="More" side="top" align="end" offset={12} width={160} className="film-menu" trigger={<button type="button" className="ib" aria-label="More"><Icon name={MoreHorizontalIcon} size={16} /></button>}>
            <Sub icon={DashboardSpeed01Icon} label="Speed" end={`${speed}×`} up width={100} className="film-menu">
              {SPEEDS.map((to) => (
                <Item key={to} checked={to === speed} onSelect={() => goAt(to)}>
                  {to}×
                </Item>
              ))}
            </Sub>
            <Item icon={Download01Icon} onSelect={() => download(src, name)}>
              Download
            </Item>
          </Menu>
          {smallWindow && <IconButton icon={small ? PictureInPictureExitIcon : PictureInPictureOnIcon} swap label={small ? "Exit picture in picture" : "Picture in picture"} side="top" onClick={smallWindow} />}
          {fullScreen && <IconButton icon={full ? ArrowShrink01Icon : ArrowExpand01Icon} swap label={full ? "Exit full screen" : "Full screen"} side="top" onClick={fullScreen} />}
        </Glass>
      </div>
    </div>
  );
}
