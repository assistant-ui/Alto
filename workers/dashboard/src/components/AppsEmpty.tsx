import type { ReactNode } from "react";

/**
 * What a list of apps shows when it has none yet (the design system's Empty): a dashed box that takes the room left,
 * with a title and a line under it (styles.css .apps-empty).
 */
export function AppsEmpty({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="apps-empty">
      <b>{title}</b>
      <p>{children}</p>
    </div>
  );
}
