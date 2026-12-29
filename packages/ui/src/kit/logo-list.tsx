import type { CSSProperties, ReactNode } from "react";
import { Icon, type AnyIcon } from "./icons";
import "./logo-list.css";

/** What something is made with, or who it works with: each one's mark on a little of its own `color`, its name, and at the other end what it is there for. With an `href` it is a link. */
export const LogoList = ({ label, items }: { label: string; items: { title: string; icon: AnyIcon; color?: string; about?: ReactNode; href?: string }[] }) => (
  <ul className="logo-list" aria-label={label}>
    {items.map(({ title, icon, color, about, href }) => {
      const row = (
        <>
          <span className="logo-disc" style={color ? ({ "--color": color } as CSSProperties) : undefined} aria-hidden>
            <Icon name={icon} size={14} />
          </span>
          <span>{title}</span>
          {about && <span>{about}</span>}
        </>
      );
      return <li key={title}>{href ? <a href={href}>{row}</a> : <div>{row}</div>}</li>;
    })}
  </ul>
);
