// After Alto's People: the flags its Pages shows over where everyone is. A person's has their initials, an agent's its critter.
import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { Critter, type CritterName } from "alto-ui/kit";
import "./flags.css";

export type Who = { name: string; color: string; critter?: CritterName };
const letters = (name: string) => name.split(/\s+/).slice(0, 2).map((word) => word[0]).join("").toUpperCase();

export const Face = ({ who }: { who: Who }) => <span className="who-face">{who.critter ? <Critter name={who.critter} size={15} /> : letters(who.name)}</span>;

/** Where someone is writing. `at` is anything that changes as they move: the flag shows for a moment each time. */
export function Caret({ who, at }: { who: Who; at?: string | number }) {
  const caret = useRef<HTMLSpanElement>(null);
  const [turned, setTurned] = useState(false);
  // It turns to the other side where its line ends.
  useLayoutEffect(() => {
    const own = caret.current!;
    const line = own.closest("p, li");
    if (line) setTurned(own.getBoundingClientRect().left + (own.firstElementChild as HTMLElement).offsetWidth > line.getBoundingClientRect().right + 16);
  });
  return (
    <span ref={caret} className="who-caret" style={{ "--who": who.color } as CSSProperties} aria-hidden>
      <span key={at} className="who-flag" data-turned={turned || undefined}>
        <Face who={who} />
        <span>{who.name}</span>
      </span>
    </span>
  );
}

/** Someone's pointer over a board. It glides from one place to the next. */
export const Pointer = ({ who, x, y }: { who: Who; x: number; y: number }) => (
  <span className="who-pointer" style={{ "--who": who.color, translate: `${x}px ${y}px` } as CSSProperties} aria-hidden>
    <svg width="18" height="18" viewBox="0 0 18 18">
      <path d="M2 1.5l13.5 7.2-6.1 1.6-3 5.9z" />
    </svg>
    <span className="who-name">
      {who.critter && <Face who={who} />}
      {who.name}
    </span>
  </span>
);
