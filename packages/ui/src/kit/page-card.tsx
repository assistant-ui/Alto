import type { ReactNode } from "react";
import { Icon, type AnyIcon } from "./icons";
import "./page-card.css";

/** Something that was made, by its first page looking out of a tile: `icon` for its kind, `about` it, and lines for the rest. `when`: how long ago it was changed. `picture`: the page itself, in place of those. */
export const PageCard = ({ name, when, icon, about, picture, onClick }: { name: string; when: string; icon: AnyIcon; about: string; picture?: ReactNode; onClick: () => void }) => (
  <button type="button" className="page-card" onClick={onClick}>
    <span className="page-tile" aria-hidden>
      <span className="page-sheet">
        {picture ?? (
          <>
            <Icon name={icon} size={16} />
            <span>{about}</span>
            <i />
            <i />
            <i />
          </>
        )}
      </span>
    </span>
    <strong>{name}</strong>
    <small>{when}</small>
  </button>
);
