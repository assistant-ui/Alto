// For the Preview app (apps/preview), which opens sound files, or an app of its own.
import { Mic02Icon, NextIcon, PauseIcon, PlayIcon, PreviousIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState, type CSSProperties } from "react";
import { Cover, type By } from "./cover";
import { Field } from "./field";
import { useGiven } from "./given";
import { numberOf, usePlayer } from "./tune";
import { Wave } from "./wave";
import "./widget.css";
import "./music.css";

/** `look`: one of Alto's wallpapers, or any word for colors of its own. `src`: a sound file, where it is not made here. `lines`: its words. */
export type Song = { title: string; by: By; look?: string; src?: string; lines?: string[] };
const BAND: By[] = [
  { name: "Iggy", critter: "orb" },
  { name: "Duo", critter: "duo" },
  { name: "Dash", critter: "dash" },
  { name: "Archie", critter: "arch" },
  { name: "Pip", critter: "pip" },
];
const SONGS: Song[] = [
  { title: "Paper boats", by: BAND[0]!, look: "lagoon", lines: ["Fold the letter down the middle", "Set it where the water bends", "Everything I couldn't tell you", "Floats a little, then it ends", "Oh, but look how far it's going", "Past the bridge and out of sight", "Little paper, little river", "Carry me a bit tonight"] },
  { title: "Slow tram", by: BAND[2]!, look: "dusk", lines: ["Take the slow tram up the hillside", "Let the quick one pass us by", "All the laundry waves like banners", "Someone's soup is on the fire", "You can have the seat by the window", "I will have the one by you", "Every stop is somebody's evening", "We could get off at a few"] },
  { title: "Kitchen light", by: BAND[1]!, look: "ember", lines: ["You had left the kitchen light on", "So I knew you'd made it home", "Two cups drying by the window", "One more chair than people own", "Tell me all about your Tuesday", "Leave the good part for the end", "I'll be here and I'll be listening", "Put the kettle on again"] },
];
const LOOKS = ["dawn", "sky", "meadow", "dusk", "lagoon", "ember"];
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const made = (words: string): Song => ({ title: words[0]!.toUpperCase() + words.slice(1), by: BAND[numberOf(words) % BAND.length]!, look: LOOKS[numberOf(words) % LOOKS.length] });

export default function Music({ songs, onAsk }: { songs?: Song[]; onAsk?: (words: string) => Promise<Song> }) {
  const [all, setAll] = useGiven(songs, undefined, SONGS);
  const [at, setAt] = useState(0);
  const [singing, setSinging] = useState(false);
  const [asking, setAsking] = useState(false);
  const song = all[at] ?? all[0]!;
  const go = (by: number) => setAt((was) => (was + by + all.length) % all.length);
  const player = usePlayer({ word: song.title, src: song.src }, () => go(1));
  const look = song.look ?? song.title;
  const part = player.length ? player.at / player.length : 0;
  const lines = singing ? song.lines : undefined;
  const line = lines ? Math.min(lines.length - 1, Math.floor(part * lines.length)) : 0;

  const ask = async (words: string) => {
    setAsking(true);
    try {
      const next = onAsk ? await onAsk(words) : made(words);
      // After the songs there are now, where the app hasn't put it there itself.
      setAll((was) => {
        const there = was.findIndex((one) => one.title === next.title && one.src === next.src);
        setAt(there < 0 ? was.length : there);
        return there < 0 ? [...was, next] : was;
      });
      if (!player.playing) player.toggle();
    } catch {
      // It stays on the song it had.
    } finally {
      setAsking(false);
    }
  };

  return (
    <div className="widget is-card music" data-playing={player.playing || undefined}>
      <div className="music-top">
        {lines ? (
          <ol style={{ "--line": line } as CSSProperties}>
            {lines.map((words, i) => (
              <li key={i}>
                <button type="button" aria-current={i === line || undefined} style={{ "--far": Math.min(3, Math.abs(i - line)) } as CSSProperties} onClick={() => player.seek((i / lines.length) * player.length + 0.01)}>
                  {words}
                </button>
              </li>
            ))}
          </ol>
        ) : (
          <div key={song.title} className="music-cover">
            <Cover look={look} by={song.by} size={184} beat={player.playing ? player.beat : undefined} />
          </div>
        )}
      </div>
      <div className="music-song">
        <p>
          <strong>{song.title}</strong>
          <span>{song.by.name}</span>
        </p>
        {song.lines && (
          <button type="button" aria-label="Words" title="Words" aria-pressed={singing} onClick={() => setSinging(!singing)}>
            <HugeiconsIcon icon={Mic02Icon} size={18} />
          </button>
        )}
      </div>
      <Wave shape={player.shape} level={player.level} at={player.at} length={player.length} onSeek={player.seek} />
      <p className="music-times">
        <span>{clock(player.at)}</span>
        <span>-{clock(player.length - player.at)}</span>
      </p>
      <div className="music-keys">
        <button type="button" aria-label="The one before" onClick={() => (player.at > 3 ? player.seek(0) : go(-1))}>
          <HugeiconsIcon icon={PreviousIcon} size={26} />
        </button>
        <button type="button" aria-label={player.playing ? "Pause" : "Play"} onClick={player.toggle}>
          <HugeiconsIcon icon={player.playing ? PauseIcon : PlayIcon} size={34} />
        </button>
        <button type="button" aria-label="The next one" onClick={() => go(1)}>
          <HugeiconsIcon icon={NextIcon} size={26} />
        </button>
      </div>
      <Field label="Play something for…" action="Make the song" busy={asking} onSend={ask} />
    </div>
  );
}
