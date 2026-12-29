// For the Stickies app (apps/stickies). `notes` are its Note, in its own paper colors.
import { Add01Icon, ArrowTurnBackwardIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMemo, useState, type CSSProperties } from "react";
import { useGiven } from "./given";
import "./widget.css";
import "./stickies-widget.css";

const COLORS = ["yellow", "pink", "blue", "green", "purple", "gray"] as const;
export type Note = { id: string; text: string; color: (typeof COLORS)[number] };
const SAMPLE: Note[] = [
  { id: "1", text: "Buy lemons\nand the good olive oil", color: "yellow" },
  { id: "2", text: "Ask Ben about the van", color: "blue" },
  { id: "3", text: "Mom's birthday is on a Thursday", color: "pink" },
  { id: "4", text: "Call it Lighthouse?", color: "green" },
];
/** How each lies in the pile. */
const LEANS = [-1.5, 3, -5, 6];

const newId = () => crypto.randomUUID?.() ?? String(Date.now());

/**
 * It keeps nothing. `onChange` gets every note each time one is written on or added, and that one, which is all to save
 * where others write too. `notes` are always drawn as the app gives them.
 */
export default function StickiesWidget({ notes: given, onChange }: { notes?: Note[]; onChange?: (notes: Note[], changed: Note) => void }) {
  // The samples are never handed to an app as if somebody wrote them.
  const [all, setAll] = useGiven(given, onChange, onChange ? [] : SAMPLE);
  const none = !all.length;
  // With none there is an empty one to write on.
  const blank = useMemo((): Note => ({ id: newId(), text: "", color: "yellow" }), [none]);
  const notes = none ? [blank] : all;
  const [on, setOn] = useState<string>();
  const top = Math.max(0, notes.findIndex((note) => note.id === on));
  const save = (next: Note[], changed: Note) => (setAll(() => next), setOn(changed.id), onChange?.(next, changed));
  const add = () => {
    const note: Note = { id: newId(), text: "", color: COLORS[all.length % COLORS.length]! };
    save([...all, note], note);
  };
  return (
    <div className="widget stickies-widget">
      {notes.map((note, i) => {
        const under = (i - top + notes.length) % notes.length;
        return (
          <div key={note.id} data-color={note.color} inert={under > 0} style={{ "--under": under, "--lean": `${LEANS[under % LEANS.length]}deg`, visibility: under > 3 ? "hidden" : undefined } as CSSProperties}>
            <textarea
              aria-label="Sticky"
              placeholder="Write something"
              spellCheck={false}
              value={note.text}
              onChange={(e) => {
                const changed = { ...note, text: e.target.value };
                save(notes.map((one) => (one === note ? changed : one)), changed);
              }}
            />
            <footer>
              <button type="button" aria-label="New sticky" title="New sticky" onClick={add}>
                <HugeiconsIcon icon={Add01Icon} size={18} />
              </button>
              <button type="button" aria-label="Next sticky" title="Next sticky" onClick={() => setOn(notes[(top + 1) % notes.length]!.id)}>
                <HugeiconsIcon icon={ArrowTurnBackwardIcon} size={18} />
              </button>
            </footer>
          </div>
        );
      })}
    </div>
  );
}
