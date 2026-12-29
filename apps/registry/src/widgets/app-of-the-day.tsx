// For the Explore app (apps/explore). The icons are Alto's own.
import { useEffect, useState } from "react";
import canvas from "../../../canvas/public/icon.svg";
import pages from "../../../pages/public/icon.svg";
import riff from "../../../riff/public/icon.svg";
import stickies from "../../../stickies/public/icon.svg";
import draw from "../../../draw/public/icon.svg";
import "./widget.css";
import "./app-of-the-day.css";

export type Pick = { id: string; name: string; line: string; about: string; icon: string };
const PICKS: Pick[] = [
  { id: "canvas", name: "Canvas", line: "Think on a wall with no edges", about: "Boards for two, or for ten", icon: canvas },
  { id: "pages", name: "Pages", line: "Write it down before it goes", about: "Pages you write together", icon: pages },
  { id: "riff", name: "Riff", line: "Hum it, and keep it", about: "Small pieces of music", icon: riff },
  { id: "stickies", name: "Stickies", line: "For what fits in one breath", about: "Notes, all in one place", icon: stickies },
  { id: "draw", name: "Draw", line: "Let the pencil go first", about: "A sheet and a few pencils", icon: draw },
];

export default function AppOfTheDay({ picks = PICKS, onOpen }: { picks?: Pick[]; onOpen?: (id: string) => void }) {
  const [at, setAt] = useState(0);
  // A server doesn't know what day it is for them.
  useEffect(() => setAt(Math.floor((Date.now() - new Date().getTimezoneOffset() * 60_000) / 86_400_000) % picks.length), [picks.length]);
  const app = picks[at];
  if (!app) return null;
  return (
    <div key={app.id} className="widget is-card app-of-the-day">
      <button type="button" className="app-of-the-day-art" aria-label="Show another app" onClick={() => setAt((at + 1) % picks.length)}>
        {[0, 1, 2, 3].map((i) => (
          <img key={i} src={app.icon} alt="" draggable={false} />
        ))}
      </button>
      <p>
        <span>App of the day</span>
        <strong>{app.line}</strong>
      </p>
      <div className="app-of-the-day-foot">
        <img src={app.icon} alt="" width={32} height={32} draggable={false} />
        <span>
          <strong>{app.name}</strong>
          <small>{app.about}</small>
        </span>
        <button type="button" onClick={() => onOpen?.(app.id)}>
          Open
        </button>
      </div>
    </div>
  );
}
