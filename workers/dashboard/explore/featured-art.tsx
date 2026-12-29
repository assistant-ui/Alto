// The pictures on Explore's big cards (featured.tsx): Alto's own things, drawn small. Each stands on a stage of 42 by 22em,
// which grows and shrinks with its card (featured.css .story-art). They say nothing to a screen reader, as the card's words do,
// but for the apps', whose icons open what they are.
import { DropletIcon, File02Icon, PencilEdit02Icon, Plant01Icon, Plant02Icon, Plant03Icon, Tick02Icon, TickDouble02Icon } from "@hugeicons/core-free-icons";
import { Icon } from "alto-ui/kit/icons";
import type { CSSProperties, ReactNode } from "react";
import type { App } from "./app-details";

/** Where a thing stands on the stage, in em. */
const at = (left: number, top: number, width?: number, turn = 0) => ({ left: `${left}em`, top: `${top}em`, ...(width && { width: `${width}em` }), ...(turn && { rotate: `${turn}deg` }) }) as CSSProperties;

/** Alto's face (public/icons/icon.svg). */
const Face = () => (
  <svg className="art-face" viewBox="0 0 40 40">
    <circle cx="20" cy="20" r="20" fill="#16171a" />
    <circle cx="15.2" cy="17.5" r="3" fill="#fff" />
    <circle cx="24.8" cy="17.5" r="3" fill="#fff" />
  </svg>
);

const byName = (apps: App[], name: string) => apps.find((app) => app.did.endsWith(`:apps:${name}`) && app.icon);
const AppImage = ({ apps, name }: { apps: App[]; name: string }) => {
  const app = byName(apps, name);
  return app ? <img src={app.icon} alt="" draggable={false} /> : null;
};

/** What was asked for, and the app it became. */
export const MakeArt = () => (
  <div aria-hidden>
    <p className="art-said" style={at(3, 4.2, 16)}>
      Make a diary for my plants. Show me who is thirsty today.
    </p>
    <p className="art-answer" style={at(3, 11.6)}>
      <Face />
      Here it is. Anything to change?
    </p>
    <div className="art-window" style={at(21.5, 3, 18)}>
      <strong>Plants</strong>
      {(
        [
          ["Fern", "Thirsty", Plant01Icon, "#d9f2dc", "#2f7d46"],
          ["Monstera", "In 2 days", Plant02Icon, "#ddeefb", "#2b6ca3"],
          ["Basil", "Thirsty", Plant03Icon, "#fdeed0", "#a2660c"],
          ["Olive tree", "In 5 days", Plant01Icon, "#eee6fb", "#6f4bb3"],
        ] as const
      ).map(([name, when, icon, ground, ink]) => (
        <div key={name} className="art-row">
          <i style={{ background: ground, color: ink }}>
            <Icon name={icon} />
          </i>
          <span>
            {name}
            <small>{when}</small>
          </span>
          <b data-on={when === "Thirsty" || undefined}>
            <Icon name={when === "Thirsty" ? DropletIcon : Tick02Icon} />
          </b>
        </div>
      ))}
    </div>
  </div>
);

/** The wall's apps, five to a row. The ones to start with are in the middle, where a phone shows them too. */
const WALL = ["draw", "shortcuts", "community", "riff", "markdown", "stickies", "canvas", "pages", "slides", "browse", "braindump", "artifacts", "inbox", "frame", "design"];
export const AppsArt = ({ apps, onDetails }: { apps: App[]; onDetails: (app: App) => void }) => (
  <div className="art-wall">
    {WALL.flatMap((name) => byName(apps, name) ?? []).map((app) => (
      <button key={app.did} type="button" aria-label={app.name} onClick={() => onDetails(app)}>
        <img src={app.icon} alt="" draggable={false} />
      </button>
    ))}
  </div>
);

const Todo = ({ done, children }: { done?: boolean; children: ReactNode }) => (
  <p className="art-todo" data-done={done || undefined}>
    <i>{done && <Icon name={Tick02Icon} />}</i>
    <span>{children}</span>
  </p>
);

/** Somebody's pointer, their name on it. */
const Pointer = ({ name, color, left, top }: { name: string; color: string; left: number; top: number }) => (
  <span className="art-pointer" style={{ ...at(left, top), "--who": color } as CSSProperties}>
    <svg viewBox="0 0 18 18">
      <path d="M2 1.5l13.5 7.2-6.1 1.6-3 5.9z" fill="var(--who)" stroke="#fff" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
    <b>{name}</b>
  </span>
);

/** An agent at work in a page, and what it did there. */
export const AgentArt = () => (
  <div aria-hidden>
    <div className="art-window" style={at(17, 2.6, 22.4)}>
      <strong>Weekend away</strong>
      <p className="art-text">Ferry at 9:40 on Saturday. Back by Sunday night.</p>
      <Todo done>Book the ferry</Todo>
      <Todo done>Ask Jo about the dog</Todo>
      <Todo>Find a place for dinner</Todo>
      <Todo>
        Pack for rain
        <em className="art-caret">
          <b>Your agent</b>
        </em>
      </Todo>
    </div>
    <div className="art-log" style={at(2, 8.6)}>
      <p>
        <Icon name={File02Icon} />
        Read Weekend away
      </p>
      <p>
        <Icon name={TickDouble02Icon} />
        Ticked off 2 to-dos
      </p>
      <p>
        <Icon name={PencilEdit02Icon} />
        Adding what’s missing
      </p>
    </div>
  </div>
);

/** A board with everyone on it. */
export const TogetherArt = () => (
  <div aria-hidden>
    <div className="art-window art-board" style={at(3, 2.6, 36)}>
      <span className="art-people">
        {(
          [
            ["A", "#8e4ec6"],
            ["J", "#f76b15"],
            ["M", "#0090ff"],
          ] as const
        ).map(([letter, color]) => (
          <i key={letter} style={{ background: color }}>
            {letter}
          </i>
        ))}
        <b>Share</b>
      </span>
      <p className="art-note" style={{ ...at(2.4, 5.4, 8.4, -2), background: "#fdf0a6" }}>
        Open with the story, not the numbers
      </p>
      <p className="art-note" style={{ ...at(13.6, 4.2, 8.4), background: "#cde2fb" }}>
        Demo: make an app live
      </p>
      <p className="art-note" style={{ ...at(24.6, 6.2, 8.4, 2), background: "#fbd3df" }}>
        Leave ten minutes for questions
      </p>
      <Pointer name="Ana" color="#8e4ec6" left={8.6} top={12.4} />
      <Pointer name="Jo" color="#d9540b" left={20.2} top={10.6} />
      <Pointer name="Mei" color="#0072cc" left={28.4} top={3.2} />
    </div>
  </div>
);

/** Files, each a sheet with the app it opens in. */
export const FilesArt = ({ apps }: { apps: App[] }) => (
  <div aria-hidden>
    {(
      [
        ["Weekend away", "pages", 2, 4.4, -6],
        ["Roadmap", "canvas", 15, 3.2, 0],
        ["Launch talk", "slides", 28, 4.4, 6],
      ] as const
    ).map(([name, app, left, top, turn]) => (
      <div key={name} className="art-file" style={at(left, top, 12, turn)}>
        <AppImage apps={apps} name={app} />
        <span>{name}</span>
      </div>
    ))}
  </div>
);

/** Alto in a window on a Mac: Home. */
export const MacArt = ({ apps }: { apps: App[] }) => (
  <div aria-hidden>
    <div className="art-mac" style={at(4, 2.8, 34)}>
      <div className="art-side">
        <p className="art-lights">
          <i style={{ background: "#ff5f57" }} />
          <i style={{ background: "#febc2e" }} />
          <i style={{ background: "#28c840" }} />
        </p>
        {["Home", "Create", "Chat", "Library", "Explore"].map((name, i) => (
          <p key={name} data-on={!i || undefined}>
            {name}
          </p>
        ))}
      </div>
      <div className="art-home">
        {(["canvas", "pages", "stickies", "browse", "slides", "markdown", "braindump", "draw"] as const).map((name) => (
          <span key={name}>
            <AppImage apps={apps} name={name} />
            <small>{byName(apps, name)?.name}</small>
          </span>
        ))}
      </div>
    </div>
  </div>
);
