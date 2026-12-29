import { DateInput as Root } from "@ui-sdk/react/date-input";
import { useState } from "react";
import { useName } from "./field";
import { ErrorShake } from "./motion";
import "./date-input.css";

/** A day written "2026-10-16", as a person here writes it. */
const written = (day: string) => new Date(`${day.slice(0, 10)}T00:00`).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });

/** Why a day can't be taken, if it is before the first or after the last that can be. */
export const outside = (day: string | null, min?: string, max?: string) =>
  day && min && day.slice(0, min.length) < min ? `Pick ${written(min)} or later.` : day && max && day.slice(0, max.length) > max ? `Pick ${written(max)} or earlier.` : undefined;

/**
 * A day typed in its parts, in the order this person's language has them: each goes on to the next as it is full, and up and
 * down arrows step it. It is written "2026-10-16", with `time` "2026-10-16T14:30", and is null until all of it is there.
 * `min`, `max`: the first and last that can be taken. `error`: another reason it can't be.
 */
export function DateInput({ label, value, time, min, max, error, disabled, readOnly, onChange }: { label?: string; value: string | null; time?: boolean; min?: string; max?: string; error?: string; disabled?: boolean; readOnly?: boolean; onChange: (value: string | null) => void }) {
  // A year is before the first for as long as it takes to type, so what is wrong shows once the field is left.
  const name = useName(label);
  const [typing, setTyping] = useState(false);
  return (
    <div onFocus={() => setTyping(true)} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setTyping(false)}>
      <ErrorShake error={error ?? (typing ? undefined : outside(value, min, max))}>
        <Root className="field date" aria-label={name} value={value} granularity={time ? "minute" : "day"} min={min} max={max} disabled={disabled} readOnly={readOnly} onValueChange={(to) => onChange(to)} />
      </ErrorShake>
    </div>
  );
}
