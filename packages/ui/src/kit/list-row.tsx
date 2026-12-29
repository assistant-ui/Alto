// An app, a service, an account: a thing to add, with what it does and one thing to do with it, or one that opens.
import type { ReactNode } from "react";
import { Icon, type AnyIcon } from "./icons";
import "./list-row.css";

/** `icon`: its brand's mark where it has one. `about`: what it does, in three to five words. `action`: an `IconButton` or a `Menu` on one, to add it or for what else it can do. `onClick`: the whole row opens what it is about, its settings in a panel, and has a chevron that says so. */
export const ListRow = ({ title, about, icon, media, action, onClick }: { title: ReactNode; about?: ReactNode; icon?: AnyIcon; media?: ReactNode; action?: ReactNode; onClick?: () => void }) => (
  <div className="list-row">
    <span className="list-media" aria-hidden>
      {icon ? <Icon name={icon} size={20} /> : media}
    </span>
    <span className="list-words">
      <strong>{onClick ? <button type="button" className="list-open" onClick={onClick}>{title}</button> : title}</strong>
      {about && <span>{about}</span>}
    </span>
    {action}
    {onClick && <Icon name="chevron-right" size={16} />}
  </div>
);
