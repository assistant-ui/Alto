// For Alto's Home and its Apps page. The icons are Alto's own.
import { Add01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState, type PointerEvent } from "react";
import calendar from "../../../calendar/public/icon.svg";
import pages from "../../../pages/public/icon.svg";
import mail from "../../../mail/public/icon.svg";
import stickies from "../../../stickies/public/icon.svg";
import canvas from "../../../canvas/public/icon.svg";
import browse from "../../../browse/public/icon.svg";
import tictactoe from "../../../tictactoe/public/icon.svg";
import slides from "../../../slides/public/icon.svg";
import draw from "../../../draw/public/icon.svg";
import riff from "../../../riff/public/icon.svg";
import community from "../../../community/public/icon.svg";
import artifacts from "../../../artifacts/public/icon.svg";
import braindump from "../../../braindump/public/icon.svg";
import explore from "../../../explore/public/icon.svg";
import { useGiven } from "./given";
import "./widget.css";
import "./favorite-apps.css";

export type App = { id: string; name: string; icon: string };
const APPS: App[] = [
  { id: "calendar", name: "Calendar", icon: calendar },
  { id: "pages", name: "Pages", icon: pages },
  { id: "mail", name: "Mail", icon: mail },
  { id: "stickies", name: "Stickies", icon: stickies },
  { id: "canvas", name: "Canvas", icon: canvas },
  { id: "browse", name: "Library", icon: browse },
  { id: "tictactoe", name: "Tic-tac-toe", icon: tictactoe },
  { id: "slides", name: "Slides", icon: slides },
  { id: "draw", name: "Draw", icon: draw },
  { id: "riff", name: "Riff", icon: riff },
  { id: "community", name: "Community", icon: community },
  { id: "artifacts", name: "Artifacts", icon: artifacts },
  { id: "braindump", name: "Brain Dump", icon: braindump },
  { id: "explore", name: "Explore", icon: explore },
];
const MOST = 8;
/** How far from an icon the pointer still makes it grow, in pixels. */
const REACH = 84;

/** It keeps nothing. `onChange` gets the chosen ids each time they change, and `ids` are always drawn as the app gives them. */
export default function FavoriteApps({ apps = APPS, ids: given, onOpen, onChange }: { apps?: App[]; ids?: string[]; onOpen?: (id: string) => void; onChange?: (ids: string[]) => void }) {
  const [ids, setIds] = useGiven(given, onChange, apps.slice(0, MOST - 1).map((app) => app.id));
  const [choosing, setChoosing] = useState(false);
  const [opened, setOpened] = useState<string>();
  const near = (e: PointerEvent<HTMLElement>, gone?: boolean) => {
    if (e.pointerType !== "mouse") return;
    for (const one of e.currentTarget.querySelectorAll<HTMLElement>("button")) {
      const box = one.getBoundingClientRect();
      const far = Math.hypot(e.clientX - box.left - box.width / 2, e.clientY - box.top - box.height / 2);
      one.style.setProperty("--near", gone ? "0" : String(Math.max(0, 1 - far / REACH)));
    }
  };
  const turn = (id: string) => {
    const next = ids.includes(id) ? ids.filter((one) => one !== id) : [...ids, id].slice(0, MOST);
    setIds(() => next);
    onChange?.(next);
  };
  if (choosing)
    return (
      <div className="widget is-card favorite-apps">
        <header>
          <span>
            {ids.length} of {MOST}
          </span>
          <button type="button" onClick={() => setChoosing(false)}>
            Done
          </button>
        </header>
        <div className="favorite-apps-all">
          {apps.map((app) => (
            <button key={app.id} type="button" role="checkbox" aria-label={app.name} title={app.name} aria-checked={ids.includes(app.id)} disabled={ids.length >= MOST && !ids.includes(app.id)} onClick={() => turn(app.id)}>
              <img src={app.icon} alt="" width={36} height={36} draggable={false} />
              <i aria-hidden>
                <HugeiconsIcon icon={Tick02Icon} size={12} />
              </i>
            </button>
          ))}
        </div>
      </div>
    );
  return (
    <div className="widget is-card favorite-apps">
      <div className="favorite-apps-row" onPointerMove={near} onPointerLeave={(e) => near(e, true)}>
        {ids.flatMap((id) => apps.find((app) => app.id === id) ?? []).map((app) => (
          <button key={app.id} type="button" data-opened={opened === app.id || undefined} onAnimationEnd={() => setOpened(undefined)} onClick={() => (setOpened(app.id), onOpen?.(app.id))}>
            <img src={app.icon} alt="" width={48} height={48} draggable={false} />
            <span>{app.name}</span>
          </button>
        ))}
        {/* With all eight chosen there is no room for Add: Edit, over the corner, changes them. */}
        {ids.length < MOST ? (
          <button type="button" data-add onClick={() => setChoosing(true)}>
            <i>
              <HugeiconsIcon icon={Add01Icon} size={20} />
            </i>
            <span>Add</span>
          </button>
        ) : null}
      </div>
      {ids.length >= MOST && (
        <button type="button" className="favorite-apps-edit" onClick={() => setChoosing(true)}>
          Edit
        </button>
      )}
    </div>
  );
}
