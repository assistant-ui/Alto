// A file in a grid: a sheet of it on a tile, and its name.
import { File01Icon } from "@hugeicons/core-free-icons";
import type { ReactNode } from "react";
import { Icon, type AnyIcon } from "./icons";
import "./file-card.css";

/** `icon`: what kind of file it is; `alto-ui/file-icon` knows it by the name. `picture`: what is in it, an `img` or a small drawing, in place of the icon. */
export function FileCard({ name, icon = File01Icon, picture, href, onClick }: { name: string; icon?: AnyIcon; picture?: ReactNode; href?: string; onClick?: () => void }) {
  const inside = (
    <>
      <span className="file-tile" aria-hidden>
        <span className="file-sheet">{picture ?? <Icon name={icon} size={24} />}</span>
      </span>
      <span className="file-name">{name}</span>
    </>
  );
  return href ? (
    <a className="file-card" href={href}>
      {inside}
    </a>
  ) : (
    <button type="button" className="file-card" onClick={onClick}>
      {inside}
    </button>
  );
}
