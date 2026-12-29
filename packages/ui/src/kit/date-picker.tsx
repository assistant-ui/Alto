import { Calendar03Icon } from "@hugeicons/core-free-icons";
import { DatePicker as Root, DatePickerContent, DatePickerInput, DatePickerTrigger, type DatePickerValue } from "@ui-sdk/react/date-picker";
import { useState } from "react";
import { Month, MONTH } from "./calendar";
import { useName } from "./field";
import { Icon } from "./icons";
import { Tip } from "./overlays/tip";
import { ErrorShake } from "./motion";
import "./date-picker.css";

/** A day in a field, typed in any usual way ("Oct 16" too) or picked from a month its button opens, or with `range` the first and last of several. Days are written "2026-10-16". `min` and `max`: the first and last that can be picked. */
export function DatePicker({ label, min, max, disabled, readOnly, ...picks }: { label?: string; min?: string; max?: string; disabled?: boolean; readOnly?: boolean } & (
  | { range?: false; value: string | null; onChange: (value: string | null) => void }
  | { range: true; value: [string, string] | null; onChange: (value: [string, string] | null) => void }
)) {
  const name = useName(label);
  const [field, setField] = useState<HTMLElement | null>(null);
  return (
    <Root
      {...MONTH}
      mode={picks.range ? "range" : "single"}
      value={picks.value}
      min={min}
      max={max}
      disabled={disabled}
      readOnly={readOnly}
      onValueChange={(to: DatePickerValue) => (picks.range ? picks.onChange(to as [string, string] | null) : picks.onChange(to as string | null))}
    >
      {({ invalid }) => (
        <>
          <ErrorShake error={invalid ? (picks.range ? "Those days can't be picked." : "That day can't be picked.") : undefined}>
            <div ref={setField} className="field date-picker" data-disabled={disabled ? "" : undefined}>
              <DatePickerInput aria-label={picks.range ? `${name}, first day` : name} />
              {picks.range && (
                <>
                  <span className="field-unit">–</span>
                  <DatePickerInput end aria-label={`${name}, last day`} />
                </>
              )}
              <Tip label="Open the calendar">
                <DatePickerTrigger className="ib">
                  <Icon name={Calendar03Icon} size={16} />
                </DatePickerTrigger>
              </Tip>
            </div>
          </ErrorShake>
          <DatePickerContent className="pop calendar" anchor={field} align="start" sideOffset={7}>
            <Month />
          </DatePickerContent>
        </>
      )}
    </Root>
  );
}
