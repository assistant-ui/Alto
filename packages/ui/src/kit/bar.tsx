import { Share08Icon } from "@hugeicons/core-free-icons";
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { Avatar } from "./avatar";
import { Icon, type AnyIcon } from "./icons";
import { Pop } from "./menu";
import { Tip } from "./tip";
import { useNarrow } from "./panel";
import "./mark-space";

/** The bar over an app's page: pills in two groups, `left` at its start and `right` at its end. It starts after a shell's own mark (--mark-space). */
export function Bar({ left, right }: { left: ReactNode; right?: ReactNode }) {
  return (
    <header className="bar">
      <div className="bar-side">{left}</div>
      {right !== undefined && <div className="bar-side">{right}</div>}
    </header>
  );
}

/** The app's own mark, first in a bar. A press shows what the app is. */
export function AppPill({ name, icon, on, onClick }: { name: string; icon: string; on?: boolean; onClick: () => void }) {
  return (
    <Tip label={`About ${name}`}>
      <button type="button" className="pill pill-app" aria-label={`About ${name}`} aria-pressed={on} onClick={onClick}>
        <img src={icon} alt="" />
      </button>
    </Tip>
  );
}

/** What is open, by its name, as the trigger of its `Menu`: rename, copy, download, delete. Before it an `icon` of the kit's, or the app's own `image`. */
export function NamePill({ icon, image, name, ref, ...props }: ({ icon: AnyIcon; image?: undefined } | { icon?: undefined; image: string }) & { name: string; ref?: Ref<HTMLButtonElement> } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button ref={ref} type="button" className="pill is-words pill-name" {...props}>
      {icon ? <Icon name={icon} /> : <img src={image} alt="" />}
      <span>{name}</span>
      <Icon name="chevron-down" />
    </button>
  );
}

/**
 * Who has it open now, and Share, in one pill at the end of a bar. The faces list everybody, each with a `note` such as "Can
 * edit": under them, or where `onPeople` puts it. On a phone Share is its icon.
 */
export function SharePill({ people, on, onPeople, onShare }: { people: { id?: string; name: string; image?: string; me?: boolean; note?: string }[]; on?: boolean; onPeople?: () => void; onShare: () => void }) {
  const narrow = useNarrow();
  const most = narrow ? 2 : 3;
  const faces = (
    <button type="button" className="pill-faces" aria-label={`${people.length} here`} aria-pressed={on} onClick={onPeople}>
      {people.slice(0, most).map(({ id, name, image }) => (
        <Avatar key={id ?? name} name={name} image={image} size={22} />
      ))}
      {people.length > most && <small>+{people.length - most}</small>}
    </button>
  );
  return (
    <div className="pill pill-share">
      {people.length > 0 &&
        (onPeople ? (
          <Tip label="Who is here">{faces}</Tip>
        ) : (
          <Pop label="Here now" tip="Who is here" align="end" className="here" trigger={faces}>
            <p className="here-title">Here now</p>
            <ul>
              {people.map(({ id, name, image, me, note }) => (
                <li key={id ?? name}>
                  <Avatar name={name} image={image} size={28} />
                  <span>{me && name !== "You" ? `${name} (you)` : name}</span>
                  {note && <small>{note}</small>}
                </li>
              ))}
            </ul>
          </Pop>
        ))}
      <Tip label="Share">
        <button type="button" aria-label="Share" onClick={onShare}>
          {narrow ? <Icon name={Share08Icon} /> : "Share"}
        </button>
      </Tip>
    </div>
  );
}
