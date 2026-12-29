import type { CSSProperties, ReactNode } from "react";
import { Icon, type AnyIcon } from "./icons";
import "./app-name.css";

/** An app, or a thing in one, named in a sentence, with its logo before it, in its own `color` where that can be read. `media`: its own picture, or a drawing of it, in place of `icon`. */
export const AppName = ({ icon, media, color, children }: { color?: string; children: string } & ({ icon: AnyIcon; media?: undefined } | { icon?: undefined; media: ReactNode })) => (
  <span className="app-tag" style={color ? ({ "--color": color } as CSSProperties) : undefined} data-tag={children} translate="no" contentEditable={false}>
    {icon ? <Icon name={icon} size={16} /> : media}
    {children}
  </span>
);
