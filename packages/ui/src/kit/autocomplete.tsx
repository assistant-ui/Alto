import { Autocomplete as Root, AutocompleteContent, AutocompleteInput, AutocompleteItem, AutocompleteItemText, AutocompleteList } from "@ui-sdk/react/autocomplete";
import { useState } from "react";
import { useName } from "./field";
import type { AnyIcon } from "./icons";
import { LineField } from "./text-field";

/** A field that suggests `options` as its words are typed, and takes any other words too. `clear`: a button that empties it. */
export function Autocomplete({ label, icon, value, options, placeholder, clear, disabled, onChange }: { label?: string; icon?: AnyIcon; value: string; options: string[]; placeholder?: string; clear?: boolean; disabled?: boolean; onChange: (value: string) => void }) {
  // The list is as wide as the field, not as its input.
  const [field, setField] = useState<HTMLLabelElement | null>(null);
  const name = useName(label);
  return (
    <Root value={value} disabled={disabled} onValueChange={(to: string) => onChange(to)}>
      <LineField ref={setField} label={name} icon={icon} value={value} clear={clear} still={disabled} onEmpty={() => onChange("")}>
        <AutocompleteInput aria-label={name} placeholder={placeholder} />
      </LineField>
      <AutocompleteContent className="menu is-suggest" anchor={field} sideOffset={4}>
        <AutocompleteList>
          {options.map((option) => (
            <AutocompleteItem key={option} className="mi" value={option}>
              <span className="mi-text">
                <AutocompleteItemText />
              </span>
            </AutocompleteItem>
          ))}
        </AutocompleteList>
      </AutocompleteContent>
    </Root>
  );
}
