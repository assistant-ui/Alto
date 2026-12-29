import { NextIcon, PauseIcon, PlayIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import { Cover, type By } from "./cover";
import { Glass } from "alto-ui/kit";
import { usePlayer } from "./tune";
import { Wave } from "./wave";
import "./widget.css";
import "./mini-player.css";

/** `look`: one of Alto's wallpapers, or any word for colors of its own. `src`: a sound file, where it is not made here. */
export type Song = { title: string; by: By; look?: string; src?: string };
const SONGS: Song[] = [
  { title: "Late garden", by: { name: "Pip", critter: "pip" }, look: "meadow" },
  { title: "Two umbrellas", by: { name: "Duo", critter: "duo" }, look: "dusk" },
  { title: "Window seat", by: { name: "Archie", critter: "arch" }, look: "sky" },
];

export default function MiniPlayer({ songs = SONGS }: { songs?: Song[] }) {
  const [at, setAt] = useState(0);
  const song = songs[at % songs.length]!;
  const next = () => setAt(at + 1);
  const player = usePlayer({ word: song.title, src: song.src }, next);
  const look = song.look ?? song.title;
  return (
    <div className="widget mini-player">
      <Glass live>
        <div key={song.title} className="mini-player-song">
          <Cover still look={look} by={song.by} size={32} beat={player.playing ? player.beat : undefined} />
          <p>
            <strong>{song.title}</strong>
            <small>{song.by.name}</small>
          </p>
        </div>
        <Wave bars={12} shape={player.shape} level={player.level} at={player.at} length={player.length} onSeek={player.seek} />
        <button type="button" aria-label={player.playing ? "Pause" : `Play ${song.title}`} onClick={player.toggle}>
          <HugeiconsIcon icon={player.playing ? PauseIcon : PlayIcon} size={20} />
        </button>
        <button type="button" aria-label="The next one" onClick={next}>
          <HugeiconsIcon icon={NextIcon} size={20} />
        </button>
      </Glass>
    </div>
  );
}
