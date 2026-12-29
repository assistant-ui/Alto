// The other people in a file, where each of them is: a caret in what they are writing, what they have selected, a block
// they picked whole, and their pointer over a board, each with their name on a flag. After Pages' (apps/pages peers.tsx).
import { useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode } from "react";
import { Avatar } from "./avatar";
import { cx } from "./cx";
import "./people.css";

export type PersonThere = { name: string; image?: string; color: string };
/** A color for each person in a file, in the order they came. */
export const PEOPLE_COLORS = ["#0090ff", "#8e4ec6", "#12a594", "#f76b15", "#e93d82", "#30a46c"];

/** Their face and name on their color. It grows from its corner, and turns to the other side at the window's edge. */
function Flag({ person: { name, image } }: { person: PersonThere }) {
  const node = useRef<HTMLSpanElement>(null);
  const [turned, setTurned] = useState(false);
  useLayoutEffect(() => {
    const flag = node.current!;
    setTurned(flag.parentElement!.getBoundingClientRect().left + flag.offsetWidth > document.documentElement.clientWidth - 8);
  });
  return (
    <span ref={node} className="who-flag" translate="no" data-turned={turned || undefined}>
      <Avatar name={name} image={image} size={16} />
      <span>{name}</span>
    </span>
  );
}

/**
 * Where someone is writing. In the text it is as high as its line; over the text, give it a place and a `height` in
 * `style`. `at` is anything that changes as it moves: the flag shows for a moment each time, and again under the pointer.
 * `open`: the flag stays.
 */
export function PersonCaret({ person, at, open, className, style, ...props }: { person: PersonThere; at?: string | number; open?: boolean } & HTMLAttributes<HTMLSpanElement>) {
  return (
    <span className={cx("who-caret", open && "is-open", className)} style={{ "--who": person.color, ...style } as CSSProperties} aria-hidden {...props}>
      <Flag key={at} person={person} />
    </span>
  );
}

/** What someone has selected. Their `PersonCaret` goes at its end. */
export const PersonSelection = ({ person, children }: { person: PersonThere; children: ReactNode }) => (
  <span className="who-selection" style={{ "--who": person.color } as CSSProperties}>
    {children}
  </span>
);

/** A block, a row or a picture that someone picked whole. */
export const PersonBox = ({ person, className, style, children, ...props }: { person: PersonThere; children: ReactNode } & HTMLAttributes<HTMLDivElement>) => (
  <div className={cx("who-box is-open", className)} style={{ "--who": person.color, ...style } as CSSProperties} {...props}>
    {children}
    <span className="who-corner" aria-hidden>
      <Flag person={person} />
    </span>
  </div>
);

/** Someone's pointer over a board, `x` and `y` from the board's corner. It glides from one place to the next. */
export const PersonPointer = ({ person, x, y }: { person: PersonThere; x: number; y: number }) => (
  <span className="who-pointer" style={{ "--who": person.color, translate: `${x}px ${y}px` } as CSSProperties} aria-hidden>
    <svg width="18" height="18" viewBox="0 0 18 18">
      <path d="M2 1.5l13.5 7.2-6.1 1.6-3 5.9z" />
    </svg>
    <span className="who-name" translate="no">{person.name}</span>
  </span>
);
