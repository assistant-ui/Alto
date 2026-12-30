// What an app's info is drawn with (AppInfo), and Library's of anything else: its rows, its parts under a
// name that folds them, the shape of each while it is read, and how an app and what it uses look. Drawn with alto-ui/app-info.css.
import { AtIcon, BotIcon, ChatGptIcon, CheckmarkBadge01Icon, ClaudeIcon, ClipboardIcon, Files01Icon, GithubIcon, Globe02Icon, GoogleGeminiIcon, GoogleIcon, Mic01Icon, Notification03Icon, ServerStack01Icon, SparklesIcon, SquareLock02Icon, Wifi01Icon } from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { useId, useState, type ReactNode } from "react";
import { Fold, Icon, Skeleton, Tip, type AnyIcon } from "../kit";
import { keep, kept } from "../storage/kept";
import { firstLetter } from "../text/first-letter";
import { FROMS, type AppConnection, type From } from "./says";

export const sentence = (s: string) => s.slice(0, 1).toUpperCase() + s.slice(1);

/** An icon or a letter on a plate the size and shape of an app's icon. */
export function Plate({ size, icon, letter }: { size: number; icon?: AnyIcon; letter?: string }) {
  return (
    <span className="glyph is-plate" style={{ width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.44)), borderRadius: Math.round(size * 0.26) }} aria-hidden>
      {icon ? <Icon name={icon} size={Math.max(14, size / 2)} /> : letter}
    </span>
  );
}

export const Picture = ({ src, size }: { src: string; size: number }) => <img className="glyph" src={src} alt="" width={size} height={size} draggable={false} />;

/** An app's icon: its first letter when it has none. */
export const AppPicture = ({ app, size }: { app: { name: string; icon?: string }; size: number }) => (app.icon ? <Picture src={app.icon} size={size} /> : <Plate size={size} letter={firstLetter(app.name)} />);

/** A skeleton's line of words, as high as the real one, so what comes stands where it stood. */
export const Words = ({ width, line = 18 }: { width: number | string; line?: number }) => (
  <span className="words" style={{ height: line }}>
    <Skeleton width={width} />
  </span>
);

/** A row, as a settings page has them: what it is, with more to say of it under that (`note`), then what it is set to or what changes it. */
export const Fact = ({ name, icon, note, children }: { name: string; icon?: IconSvgElement; note?: ReactNode; children?: ReactNode }) => (
  <div>
    {icon && <Icon name={icon} size={18} />}
    <dt>
      {name}
      {note && <small>{note}</small>}
    </dt>
    <dd>{children}</dd>
  </div>
);
export const Facts = ({ label, children }: { label: string; children: ReactNode }) => (
  <Part label={label}>
    <dl>{children}</dl>
  </Part>
);
const partOpen = (label: string) => kept<boolean>(`info:${label}`) ?? true;
/** A part of the Info panel, under a name that folds it. One folded stays so for everything it is about, and after a reload. `count`: how many it lists, null while that is still read. */
export function Part({ label, count, children }: { label: string; count?: number | null; children: ReactNode }) {
  const [open, setOpen] = useState(() => partOpen(label));
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h4>
        <button type="button" id={id} aria-expanded={open} onClick={() => (setOpen(!open), keep(`info:${label}`, !open))}>
          {label}
          {count !== undefined && <small>{count ?? <Skeleton width={8} />}</small>}
          <Icon name="chevron-right" size={14} />
        </button>
      </h4>
      <Fold open={open}>{children}</Fold>
    </section>
  );
}

/** A part of it, folded if the person left it so. */
export const PartSkeleton = ({ label, n }: { label: string; n: number }) => (
  <section>
    <h4>
      <Words width={label.length * 6} line={18} />
    </h4>
    <Fold open={partOpen(label)}>
      <FactsSkeleton n={n} />
    </Fold>
  </section>
);

/** Rows as Facts has them. `noted`: with a line under each name. */
export const FactsSkeleton = ({ n, noted, icons }: { n: number; noted?: boolean; icons?: boolean }) => (
  <dl>
    {Array.from({ length: n }, (_, i) => (
      <div key={i}>
        {icons && <Skeleton width={18} height={18} radius={5} />}
        <dt>
          <Words width={56 + ((i * 2) % 3) * 16} />
          {noted && (
            <small>
              <Words width={160 - (i % 2) * 32} line={16} />
            </small>
          )}
        </dt>
        <dd>
          <Words width={48 + (i % 3) * 16} />
        </dd>
      </div>
    ))}
  </dl>
);

/** Two rows as Things has them. */
export const ThingsSkeleton = () => (
  <ul aria-hidden>
    {[88, 64].map((width) => (
      <li key={width}>
        <Skeleton width={18} height={18} radius={4} />
        <Words width={width} />
        <small>
          <Words width={96} />
        </small>
      </li>
    ))}
  </ul>
);

/** When something was, to the minute. */
export const When = ({ name, note, at }: { name: string; note?: string; at: number }) => (
  <Fact name={name} note={note}>
    <time dateTime={new Date(at).toISOString()}>{new Date(at).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" })}</time>
  </Fact>
);
/** Who an app is by, with the mark that Alto checked it. */
export const Verified = ({ by }: { by: string }) => (
  <div className="info-by">
    <span>{by}</span>
    <Tip label={`Verified: signed by ${by.replace(/^by /i, "")}`}>
      <span role="img" aria-label="Verified">
        <Icon name={CheckmarkBadge01Icon} size={16} />
      </span>
    </Tip>
  </div>
);
/** What may be too long for its row, such as an ID: its start, and all of it in its tooltip. */
export const Long = ({ children, href }: { children: string; href?: string }) => (
  <Tip label={children} side="top">
    {href ? (
      <a className="about-long" href={href} target="_blank" rel="noopener noreferrer">
        {children.replace(/^https:\/\//, "")}
      </a>
    ) : (
      <span className="about-long">{children}</span>
    )}
  </Tip>
);

export const DOES = { reads: "Read-only", destroys: "Destructive" };

const MAY: Readonly<Record<string, IconSvgElement>> = { ai: SparklesIcon, microphone: Mic01Icon, github: GithubIcon, atproto: AtIcon, clipboard: ClipboardIcon, "local-network": Wifi01Icon, agents: BotIcon, names: Files01Icon, notifications: Notification03Icon };
/** An icon for what an app may use. */
export const mayIcon = ({ cap }: { cap: string }) => MAY[cap] ?? SquareLock02Icon;

/** What the person answered an app that asked. */
export const STATES = { granted: "Allowed", asks: "Asks first", denied: "Not allowed", unread: "Not known" };
const CONNECTS = { github: GithubIcon, atproto: AtIcon, server: ServerStack01Icon, site: Globe02Icon };
/** The websites with a mark of their own, by their domain: the first that fits. */
const MARKS: [string, IconSvgElement][] = [
  ["anthropic.com", ClaudeIcon],
  ["claude.com", ClaudeIcon],
  ["openai.com", ChatGptIcon],
  ["generativelanguage.googleapis.com", GoogleGeminiIcon],
  ["googleapis.com", GoogleIcon],
];
/** An icon for what an app connects to. */
export const connectsBy = ({ kind, name }: AppConnection) => (kind === "site" && MARKS.find(([domain]) => name === domain || name.endsWith(`.${domain}`))?.[1]) || CONNECTS[kind as keyof typeof CONNECTS];

/** Where an app is from, each on a tone of its own. */
export const Source = ({ from }: { from: From }) => (
  <span className="source" data-from={from}>
    {FROMS[from]}
  </span>
);

/** The channel of a feed of the person's own. */
export const CUSTOM = "custom";
/** A channel by the name its publisher gave it, "stable" where it is the only one. */
export const channelName = (name: string) => (name === CUSTOM ? "Custom feed URL" : sentence(name));
