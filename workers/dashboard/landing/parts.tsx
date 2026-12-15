// The design system's components the landing page uses, as React: Icon, ButtonLink, LearnMore, Hero, NavBar, Footer.
// Their look is landing.css. From assistant-ui/appOS.docs (components/), with Next's Link as plain links.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import nodes from "./icons.json";

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(" ");

export type IconName = keyof typeof nodes;

/** A Hugeicons glyph from the design system's set: stroke rounded, a 24-unit grid, 1.5 stroke, the colour of its text. */
export function Icon({ name, size = 16, className }: { name: IconName; size?: number; className?: string }) {
  const parts = nodes[name] as [string, Record<string, string>][];
  return (
    <svg className={cx("hs-icon", className)} width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      {parts.map(([tag, attrs], i) => {
        const Tag = tag as "path";
        return <Tag key={i} {...attrs} />;
      })}
    </svg>
  );
}

/** A pill for one named action, as a link. At most one primary per view. */
export function ButtonLink({
  href,
  variant = "secondary",
  size = "md",
  onClick,
  children,
}: {
  href: string;
  variant?: "primary" | "secondary" | "ghost";
  size?: "sm" | "md" | "lg";
  onClick?: () => void;
  children: ReactNode;
}) {
  return (
    <a href={href} onClick={onClick} className={cx("hs-btn", `hs-btn-${variant}`, size !== "md" && `hs-btn-${size}`)}>
      <span className="hs-btn-label">{children}</span>
    </a>
  );
}

const Arrow = () => (
  <svg className="hs-learn-arrow" width={16} height={14} viewBox="0 0 16 14" fill="none" aria-hidden>
    <path className="hs-learn-stem" d="M13 7H3.5" pathLength={1} />
    <path className="hs-learn-head" d="M5.5 3 9.5 7l-4 4" />
  </svg>
);

/** An onward link: its words underline and an arrow grows on hover. `external` opens it in a new tab. */
export function LearnMore({ href, external, children }: { href: string; external?: boolean; children?: ReactNode }) {
  return (
    <a href={href} className="hs-learn" {...(external && { rel: "noreferrer", target: "_blank" })}>
      <span className="hs-learn-text">{children ?? "Learn more"}</span>
      <Arrow />
    </a>
  );
}

/** The opening of a page: eyebrow, headline, supporting line and actions, rising in line by line. */
export function Hero({
  title,
  description,
  eyebrow,
  actions,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  eyebrow?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const lines = [
    eyebrow != null && <div className="hs-hero-eyebrow">{eyebrow}</div>,
    <h1 className="hs-hero-title">{title}</h1>,
    description != null && <p className="hs-hero-desc">{description}</p>,
    actions != null && <div className="hs-hero-actions">{actions}</div>,
  ].filter(Boolean);
  return (
    <section className="hs-hero hs-hero-lg hs-hero-center">
      <div className="hs-hero-text">
        <div className="hs-textreveal">
          {lines.map((line, i) => (
            <div key={i} className="hs-textreveal-item" style={{ "--i": i } as CSSProperties}>
              {line}
            </div>
          ))}
        </div>
      </div>
      {children != null && <div className="hs-hero-media">{children}</div>}
    </section>
  );
}

/**
 * The bar across the top: the name (home), the links, and `actions`. Below 640px of its own width the links fold into
 * a menu button.
 */
export function NavBar({ links, actions }: { links: { label: string; href: string }[]; actions?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  return (
    <header ref={root} className="hs-navbar hs-navbar-sticky" data-open={open ? "" : undefined}>
      <div className="hs-navbar-row">
        <a className="hs-navbar-brand" href="/">
          appOS
        </a>
        <nav className="hs-navbar-links" aria-label="Main">
          {links.map((l) => (
            <a key={l.href} href={l.href} className="hs-navbar-link">
              {l.label}
            </a>
          ))}
        </nav>
        <div className="hs-navbar-actions">
          {actions}
          <button
            type="button"
            className="hs-iconbtn hs-iconbtn-ghost hs-navbar-toggle"
            aria-label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <Icon name={open ? "cancel-01" : "menu-01"} />
          </button>
        </div>
      </div>
      <nav className="hs-navbar-sheet" aria-label="Main menu" inert={!open}>
        {links.map((l) => (
          <a key={l.href} href={l.href} className="hs-navbar-sheetlink" onClick={() => setOpen(false)}>
            {l.label}
          </a>
        ))}
      </nav>
    </header>
  );
}

export interface FooterColumn {
  title: string;
  /** `external`: opens in a new tab. */
  links: { label: string; href: string; external?: boolean }[];
}

/** The name and one line about it at the left, columns of links at the right, and a quiet bottom row under a hairline. */
export function Footer({ description, columns, note }: { description?: ReactNode; columns: FooterColumn[]; note?: ReactNode }) {
  return (
    <footer className="hs-footer">
      <div className="hs-footer-top">
        <div className="hs-footer-about">
          <a className="hs-footer-brand" href="/">
            appOS
          </a>
          {description != null && <p className="hs-footer-desc">{description}</p>}
        </div>
        <div className="hs-footer-cols">
          {columns.map((c, i) => {
            const id = `hs-footer-${i}-${c.title.replace(/\W+/g, "-")}`;
            return (
              <nav key={c.title} className="hs-footer-col" aria-labelledby={id}>
                <div id={id} className="hs-footer-title">
                  {c.title}
                </div>
                <ul className="hs-footer-list">
                  {c.links.map((l) => (
                    <li key={l.label}>
                      <a className="hs-footer-link" href={l.href} {...(l.external && { rel: "noreferrer", target: "_blank" })}>
                        {l.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>
            );
          })}
        </div>
      </div>
      {note != null && (
        <div className="hs-footer-bottom">
          <span className="hs-footer-note">{note}</span>
        </div>
      )}
    </footer>
  );
}
