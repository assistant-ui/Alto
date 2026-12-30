// The tags of a thing. From Pages.
import { Add01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { useState, type CSSProperties } from "react";
import { commitFirst, composing } from "../input/keys";
import { Icon } from "./icons";
import "./tags.css";

/** A tag keeps its color wherever it is: it comes from its name. */
const COLORS = ["#e5484d", "#f76b15", "#e2a336", "#30a46c", "#12a594", "#3e8ef7", "#8e4ec6", "#d6409f"];
const colorOf = (tag: string) => COLORS[[...tag].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) >>> 0, 7) % COLORS.length];

/** With `onChange` there is a field after them that adds one: Enter or a comma adds what is typed, and Backspace in the empty field takes the last one off. The second press of two on a cross may be on the next tag's, which has moved there. `most`: how many it can have. */
export function Tags({ label = "Tags", tags, most = 12, onChange }: { label?: string; tags: string[]; most?: number; onChange?: (tags: string[]) => void }) {
  const [text, setText] = useState("");
  const add = (typed: string) => {
    const next = [...tags];
    for (const tag of typed.split(",").map((t) => t.trim())) if (tag && !next.includes(tag) && next.length < most) next.push(tag);
    if (next.length > tags.length) onChange!(next);
    setText("");
  };
  return (
    <div className="tag-list" role="group" aria-label={label}>
      {tags.map((tag) => (
        <span key={tag} className="tag-pill" style={{ "--color": colorOf(tag) } as CSSProperties}>
          <i aria-hidden />
          <span>{tag}</span>
          {onChange && (
            <button type="button" aria-label={`Remove ${tag}`} onClick={(e) => e.detail < 2 && onChange(tags.filter((t) => t !== tag))}>
              <Icon name={Cancel01Icon} size={10} />
            </button>
          )}
        </span>
      ))}
      {onChange && tags.length < most && (
        <label className="tag-new">
          <Icon name={Add01Icon} size={12} />
          <input
            aria-label="Add a tag"
            placeholder="Add"
            value={text}
            maxLength={32}
            onChange={(e) => {
              // What comes after the last comma is still being typed.
              const at = e.target.value.lastIndexOf(",");
              if (at >= 0) add(e.target.value.slice(0, at));
              setText(e.target.value.slice(at + 1).trimStart());
            }}
            onBlur={() => add(text)}
            onKeyDown={(e) => {
              if (composing(e) || (e.key === "Enter" && commitFirst(e))) return;
              if (e.key === "Enter") (e.preventDefault(), add(text));
              else if (e.key === "Backspace" && !text && tags.length) onChange(tags.slice(0, -1));
            }}
          />
        </label>
      )}
    </div>
  );
}
