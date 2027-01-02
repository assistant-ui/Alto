// The tags of a thing. From Pages.
import { Add01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { useState, type CSSProperties } from "react";
import { commitFirst, composing } from "../input/keys";
import { oneLine } from "../text/one-line";
import { Icon } from "./icons";
import "./tags.css";

/** The commas of Chinese, Japanese and Arabic keyboards, which part tags as "," does. */
const WIDE_COMMAS = /[，、､،]/g;

/** A tag keeps its color wherever it is: it comes from its name. */
const COLORS = ["#e5484d", "#f76b15", "#e2a336", "#30a46c", "#12a594", "#3e8ef7", "#8e4ec6", "#d6409f"];
const colorOf = (tag: string) => COLORS[[...tag].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) >>> 0, 7) % COLORS.length];

/**
 * With `onChange` there is a field after them that adds one: Enter or a comma adds what is typed (a paste of several too),
 * and a new press of Backspace in the empty field takes the last one off. `most`: how many it can have, each of `long`
 * characters at most. `onLeft`: the ones that were over that, for the app to say.
 */
export function Tags({ label = "Tags", tags, most = 12, long = 32, onChange, onLeft }: { label?: string; tags: string[]; most?: number; long?: number; onChange?: (tags: string[]) => void; onLeft?: (left: string[]) => void }) {
  const [text, setText] = useState("");
  const add = (typed: string) => {
    const next = [...tags];
    const left: string[] = [];
    for (const tag of oneLine(typed).replace(WIDE_COMMAS, ",").split(",").map((t) => t.trim())) if (tag && !next.includes(tag)) (tag.length <= long && next.length < most ? next : left).push(tag);
    if (next.length > tags.length) onChange!(next);
    if (left.length) onLeft?.(left);
    setText("");
  };
  return (
    <div className="tag-list" role="group" aria-label={label}>
      {tags.map((tag) => (
        <span key={tag} className="tag-pill" style={{ "--color": colorOf(tag) } as CSSProperties}>
          <i aria-hidden />
          <span>{tag}</span>
          {onChange && (
            <button type="button" aria-label={`Remove ${tag}`} onClick={() => onChange(tags.filter((t) => t !== tag))}>
              <Icon name={Cancel01Icon} size={10} />
            </button>
          )}
        </span>
      ))}
      {onChange && (tags.length < most || text) && (
        <label className="tag-new">
          <Icon name={Add01Icon} size={12} />
          <input
            aria-label="Add a tag"
            placeholder="Add tag"
            value={text}
            // Off while a pasted piece over it is in the field: nothing could be typed there, not even over a selection.
            maxLength={text.length > long ? undefined : long}
            onPaste={(e) => {
              // maxLength is one tag's, and would cut a paste of several: it is off until that is in (onChange).
              if (e.clipboardData.getData("text/plain").replace(WIDE_COMMAS, ",").includes(",")) e.currentTarget.removeAttribute("maxlength");
            }}
            onChange={(e) => {
              if (text.length <= long) e.target.maxLength = long;
              // What comes after the last comma is still being typed: it stays in the field.
              // A wide comma inside a composition (Japanese "、") waits for Enter: taking it now would break the composition off.
              const typed = (e.nativeEvent as InputEvent).isComposing ? e.target.value : e.target.value.replace(WIDE_COMMAS, ",");
              const at = typed.lastIndexOf(",");
              if (at < 0) return setText(e.target.value);
              add(e.target.value.slice(0, at));
              setText(e.target.value.slice(at + 1).trimStart());
            }}
            onBlur={() => add(text)}
            onKeyDown={(e) => {
              if (composing(e) || (e.key === "Enter" && commitFirst(e))) return;
              if (e.key === "Enter") (e.preventDefault(), add(text));
              else if (e.key === "Backspace" && !e.repeat && !text && tags.length) onChange(tags.slice(0, -1));
            }}
          />
        </label>
      )}
    </div>
  );
}
