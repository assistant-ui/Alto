// A card with a small picture at its start: a wallpaper's colors with a few pieces of what the card is about on them.
import type { CSSProperties, ReactNode } from "react";
import { Avatar } from "./avatar";
import { bgColors, bgGradient } from "./bg-colors";
import { Icon, type AnyIcon } from "./icons";
import "./picture-card.css";

/** `bg`: the wallpaper its picture is on, one of `BACKGROUNDS` or any name. `picture`: what is on it, a `PictureTiles`, `PictureRows` or `PictureStack`, or something else. With `href` it is a link, with `onClick` a button. */
export function PictureCard({ title, about, bg, picture, href, onClick }: { title: string; about?: ReactNode; bg: string; picture?: ReactNode; href?: string; onClick?: () => void }) {
  const inside = (
    <>
      {/* The words beside it say what it shows. */}
      <span className="picture-art" style={{ "--wallpaper": bgGradient(bgColors(bg)) } as CSSProperties} aria-hidden>
        {picture}
      </span>
      <span className="picture-words">
        <strong>{title}</strong>
        {about && <span>{about}</span>}
      </span>
    </>
  );
  if (href)
    return (
      <a className="picture-card" href={href}>
        {inside}
      </a>
    );
  return onClick ? (
    <button type="button" className="picture-card" onClick={onClick}>
      {inside}
    </button>
  ) : (
    <div className="picture-card">{inside}</div>
  );
}

/** Icons, a tile each, in a line that goes on past both edges. An odd number leaves one in the middle. */
export const PictureTiles = ({ icons }: { icons: AnyIcon[] }) => (
  <span className="picture-tiles">
    {icons.map((icon, i) => (
      <span key={i}>
        <Icon name={icon} size={14} />
      </span>
    ))}
  </span>
);

/** Three files or places, each a step further in. */
export const PictureRows = ({ rows }: { rows: { icon: AnyIcon; label: string }[] }) => (
  <span className="picture-rows">
    {rows.map(({ icon, label }) => (
      <span key={label}>
        <Icon name={icon} size={9} />
        {label}
      </span>
    ))}
  </span>
);

/** Three messages, the first over the others. */
export const PictureStack = ({ messages }: { messages: { name: string; image?: string; text: string }[] }) => (
  <span className="picture-stack">
    {messages.map(({ name, image, text }) => (
      <span key={name}>
        <Avatar name={name} image={image} size={12} />
        <span>
          <b>{name}</b>
          {text}
        </span>
      </span>
    ))}
  </span>
);
