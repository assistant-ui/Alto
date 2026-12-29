// What a page's icon is picked from, in two tabs: the emoji, and the glyphs drawn for Pages (glyphs.tsx). A pick is the
// icon as the file keeps it: an emoji as itself, a glyph as "glyph:" and its name. Under them, with an icon picked
// already, the way to take it off.
import { Delete02Icon } from "@hugeicons/core-free-icons";
import { EMOJI, Icon, Segments, Tip } from "alto-ui/kit";
import { useState } from "react";
import { GLYPHS } from "../shared/glyphs";
import { Glyph, GLYPH, glyphOf } from "./glyphs";
import "./icon-picker.css";

const TABS = [{ value: "emojis", label: "Emojis" }, { value: "icons", label: "Icons" }] satisfies { value: string; label: string }[];

/** `value`: the page's icon, "" for none. `onPick`: the icon it is to be, "" for none. */
export function IconPicker({ value, onPick }: { value: string; onPick: (icon: string) => void }) {
  const glyph = glyphOf(value);
  // It opens on the tab the page's icon is in.
  const [tab, setTab] = useState<(typeof TABS)[number]["value"]>(glyph ? "icons" : "emojis");
  return (
    <>
      <div className="icon-tabs">
        <Segments label="Kind of icon" value={tab} options={TABS} onChange={setTab} />
      </div>
      {/* Both grids are there, and the one whose tab is closed is out of reach and takes no room (icon-picker.css). */}
      <div className="icon-kinds">
        <div className="icons" role="group" aria-label="Emojis" inert={tab !== "emojis"}>
          {EMOJI.map((emoji) => (
            <button key={emoji} type="button" aria-pressed={emoji === value} onClick={() => onPick(emoji)}>
              {emoji}
            </button>
          ))}
        </div>
        <div className="icons icon-glyphs" role="group" aria-label="Icons" inert={tab !== "icons"}>
          {GLYPHS.map(({ name, label }) => (
            <Tip key={name} label={label}>
              <button type="button" aria-label={label} aria-pressed={name === glyph} onClick={() => onPick(GLYPH + name)}>
                <Glyph name={name} />
              </button>
            </Tip>
          ))}
        </div>
      </div>
      {value && (
        <div className="pick-foot">
          <button type="button" className="tb is-danger" onClick={() => onPick("")}>
            <Icon name={Delete02Icon} />
            <span>Remove icon</span>
          </button>
        </div>
      )}
    </>
  );
}
