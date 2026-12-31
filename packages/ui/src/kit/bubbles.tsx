import type { CSSProperties, ReactNode } from "react";
import { cx } from "./cx";
import "./bubbles.css";

/** A short talk, in bubbles: theirs gray, yours in the `color` of who you talk to, or blue. White has to be readable on it. What one person says in a row stays together, and its last bubble points at them. `typing`: they are writing. `seen`: a word under your last one, such as "Seen". `plain`: not said but shown among it, with no bubble, such as a file or what was done. */
export const Bubbles = ({ label, color, messages, typing, seen }: { label: string; color?: string; messages: { id: string; mine?: boolean; plain?: boolean; text: ReactNode }[]; typing?: boolean; seen?: string }) => (
  <div className="bubbles-log" role="log" aria-label={label}>
    <ol className="bubbles" style={color ? ({ "--color": color } as CSSProperties) : undefined}>
      {messages.map(({ id, mine, plain, text }, i) => {
        const next = messages[i + 1];
        const last = !plain && (next ? next.plain || !next.mine !== !mine : mine || !typing);
        return (
          <li key={id} className={cx(mine && "is-mine", plain && "is-plain", last && "is-last")}>
            {mine && <span className="sr-only">You: </span>}
            {text}
          </li>
        );
      })}
      {typing && (
        <li className="is-typing is-last">
          <span className="sr-only">Writing</span>
          <i />
          <i />
          <i />
        </li>
      )}
      {seen && !typing && messages.at(-1)?.mine && <li className="bubbles-seen">{seen}</li>}
    </ol>
  </div>
);
