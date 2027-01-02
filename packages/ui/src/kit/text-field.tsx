// A line of words to type, with what Base's TextField does: its words go off to the right as it is cleared, and it shakes
// when what is in it can't be taken.
import { CancelCircleIcon } from "@hugeicons/core-free-icons";
import { useEffect, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode, type Ref } from "react";
import { LimitedField, useInField, useName } from "./field";
import { Tip } from "./tip";
import { Icon, type AnyIcon } from "./icons";
import { keep } from "./keep";
import { ErrorShake } from "./motion";

/** How long a word takes to go, and how long after the one before it, matching .field-word. */
const [GO, AFTER] = [400, 40];
/** Past this many the words go together, so a long line is gone as soon as a short one. */
const APART = 8;

/** The frame of a field for one line, around its input: an icon, words that stay, and the button that empties it. `still`: it can't be emptied. */
export function LineField({ ref, label, icon, before, after, value, clear, still, onEmpty, children }: { ref?: Ref<HTMLLabelElement>; label: string; icon?: AnyIcon; before?: string; after?: string; value: string; clear?: boolean; still?: boolean; onEmpty: () => void; children: ReactNode }) {
  const slot = useRef<HTMLSpanElement>(null);
  // The words on their way out, and how far the input was scrolled along them.
  const [gone, setGone] = useState<{ words: string[]; from: number }>();
  useEffect(() => {
    if (!gone) return;
    const over = setTimeout(() => setGone(undefined), GO + AFTER * Math.min(gone.words.length, APART));
    return () => clearTimeout(over);
  }, [gone]);
  const empty = () => {
    const input = slot.current!.querySelector("input")!;
    // A password's words are never drawn.
    if (input.type !== "password") setGone({ words: value.split(/(?<=\s)(?=\S)/), from: input.scrollLeft });
    onEmpty();
    input.focus();
  };
  // Words typed meanwhile take their place.
  const going = value ? undefined : gone;
  const shown = !!value && !still;
  return (
    <label ref={ref} className="field">
      {icon && <Icon name={icon} />}
      {before && <span className="field-unit">{before}</span>}
      <span ref={slot} className="field-slot" data-clearing={going ? "" : undefined}>
        {children}
        {going && (
          <span className="field-gone" aria-hidden>
            <span style={{ marginLeft: -going.from }}>
              {going.words.map((word, i) => (
                <span key={i} style={{ "--i": Math.min(i, APART) } as CSSProperties}>
                  {word}
                </span>
              ))}
            </span>
          </span>
        )}
      </span>
      {after && <span className="field-unit">{after}</span>}
      {clear && (
        <Tip label="Clear">
          <button type="button" className="field-clear" aria-label={`Clear ${label}`} data-shown={shown ? "" : undefined} tabIndex={shown ? 0 : -1} onMouseDown={keep} onClick={empty}>
            <Icon name={CancelCircleIcon} />
          </button>
        </Tip>
      )}
    </label>
  );
}

/**
 * A field for one line. `clear`: a button that empties it while it has words. `error`: why what is in it can't be taken,
 * which shakes it and stands under it; `tries` goes up with each try, so the same error shakes again. The rest is its
 * input's own, so what `useDraft` answers can be spread on it. Its `onChange` hears a clear as words that are empty.
 * `most` replaces `maxLength` with a warning. `length` defaults to trimmed Unicode code points. `to` names the action that waits.
 * `before`, `after`: words that stay around what is typed, as "https://". In a `Field` it needs no `label`.
 */
export function TextField({ label, icon, before, after, value, clear, error, tries, most, length, to, onChange, ...input }: {
  label?: string;
  icon?: AnyIcon;
  before?: string;
  after?: string;
  value: string;
  clear?: boolean;
  error?: string;
  tries?: number;
  most?: number;
  length?: number;
  to?: string;
  onChange: (e: { target: { value: string } }) => void;
} & Omit<ComponentProps<"input">, "value" | "onChange" | "aria-label">) {
  const name = useName(label);
  const count = length ?? (most === undefined ? 0 : [...value.trim()].length);
  const props = useInField({ ...input, maxLength: most === undefined ? input.maxLength : undefined, "aria-label": name, "aria-invalid": error || (most !== undefined && count > most) ? true : undefined });
  return (
    <LimitedField length={count} most={most} to={to}>
      <ErrorShake error={error} tries={tries}>
        <LineField label={name} icon={icon} before={before} after={after} value={value} clear={clear} still={props.disabled || props.readOnly} onEmpty={() => onChange({ target: { value: "" } })}>
          <input {...props} value={value} onChange={onChange} />
        </LineField>
      </ErrorShake>
    </LimitedField>
  );
}
