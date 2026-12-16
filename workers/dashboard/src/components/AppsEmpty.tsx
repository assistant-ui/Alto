import type { ReactNode } from "react";
import { Icon } from "./Icon";

/**
 * What a list of apps shows when it has none yet (the design system's Empty): a dashed box that takes the room left,
 * with an icon tile, a title, a line under it and the ways to start (styles.css .apps-empty).
 */
export function AppsEmpty({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="apps-empty">
      <span className="apps-empty-icon">
        <Icon name="grid-view" size={20} />
      </span>
      <b>{title}</b>
      <p>{children}</p>
      {actions && <div className="apps-empty-actions">{actions}</div>}
    </div>
  );
}
