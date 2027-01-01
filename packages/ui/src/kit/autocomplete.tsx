import { Autocomplete as Root, AutocompleteContent, AutocompleteInput, AutocompleteItem, AutocompleteItemText, AutocompleteList, createAutocompleteController } from "@ui-sdk/react/autocomplete";
import { useRef, useState } from "react";
import { useName } from "./field";
import type { AnyIcon } from "./icons";
import { LineField } from "./text-field";

/** A suggestion: its words, or with a `value` of its own (two places of one name) and `end`, a few words after it in gray. */
type Suggestion = string | { value: string; label: string; end?: string };

/**
 * A field that suggests `options` as its words are typed, and takes any other words too. `clear`: a button that empties it.
 * `found`: options a search already matched to the words, shown as they come and the first ready for Enter; `loading`
 * while the next are on their way. `onPick`: the suggestion chosen, by its value. `onChange` says why the words changed
 * (ui-sdk's reason: typed, or a choice), which async options load by.
 */
export function Autocomplete({ label, icon, value, options, placeholder, clear, disabled, found, loading, onChange, onPick }: { label?: string; icon?: AnyIcon; value: string; options: Suggestion[]; placeholder?: string; clear?: boolean; disabled?: boolean; found?: boolean; loading?: boolean; onChange: (value: string, reason?: string) => void; onPick?: (value: string) => void }) {
  // The list is as wide as the field, not as its input.
  const [field, setField] = useState<HTMLLabelElement | null>(null);
  const name = useName(label);
  const [controller] = useState(createAutocompleteController);
  // A tap need not highlight the item, and filling in a label can move the highlight before the list closes.
  const pressed = useRef<string | null>(null);
  return (
    <Root
      controller={controller}
      value={value}
      disabled={disabled}
      filter={found ? false : undefined}
      autoHighlight={found}
      status={loading ? "loading" : "idle"}
      onValueChange={(to, details) => {
        if (details.item) pressed.current = details.item.value;
        onChange(to, details.reason);
      }}
      onOpenChange={(_, { reason }) => {
        // Choosing the exact words already in the field closes the list without a value change.
        if (reason === "item-press") {
          const picked = pressed.current ?? controller.getHighlighted();
          if (picked !== null) onPick?.(picked);
        }
        pressed.current = null;
      }}
    >
      <LineField ref={setField} label={name} icon={icon} value={value} clear={clear} still={disabled} onEmpty={() => onChange("")}>
        <AutocompleteInput aria-label={name} placeholder={placeholder} />
      </LineField>
      <AutocompleteContent className="menu is-suggest" anchor={field} sideOffset={4}>
        <AutocompleteList>
          {options.map((option) => {
            const { value, label, end } = typeof option === "string" ? { value: option, label: option, end: undefined } : option;
            return (
              <AutocompleteItem key={value} className="mi" value={value} label={label} onClickCapture={() => void (pressed.current = value)}>
                <span className="mi-text">
                  <AutocompleteItemText />
                </span>
                {end && <span className="mi-end">{end}</span>}
              </AutocompleteItem>
            );
          })}
        </AutocompleteList>
      </AutocompleteContent>
    </Root>
  );
}
