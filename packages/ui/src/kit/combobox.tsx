import { Combobox as Root, ComboboxChip, ComboboxChipRemove, ComboboxChips, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxItemIndicator, ComboboxItemText, ComboboxList, ComboboxTrigger, ComboboxValue } from "@ui-sdk/react/combobox";
import { useState } from "react";
import { useName } from "./field";
import { Icon } from "./icons";
import { keep } from "./keep";
import "./combobox.css";

type Option = { value: string; label: string; disabled?: boolean };

/** A choice from a list too long to look through, found by typing. With `multiple`, any of several, each a chip in the field. `none`: what it says when nothing matches. */
export function Combobox({ label, options, placeholder, none = "Nothing found", disabled, ...picks }: { label?: string; options: Option[]; placeholder?: string; none?: string; disabled?: boolean } & (
  | { multiple?: false; value: string | null; onChange: (value: string | null) => void }
  | { multiple: true; value: string[]; onChange: (value: string[]) => void }
)) {
  // The list is as wide as the field, not as its input.
  const [field, setField] = useState<HTMLDivElement | null>(null);
  const name = useName(label);
  const labelOf = (value: string) => options.find((o) => o.value === value)?.label ?? value;
  const input = <ComboboxInput aria-label={name} placeholder={placeholder} />;
  const inside = (
    <>
      <div ref={setField} className="field combo" data-disabled={disabled || undefined}>
        {picks.multiple ? (
          <ComboboxChips className="combo-chips">
            <ComboboxValue>
              {() =>
                picks.value.map((value) => (
                  <ComboboxChip key={value} className="combo-chip" value={value}>
                    {labelOf(value)}
                    <ComboboxChipRemove aria-label={`Remove ${labelOf(value)}`} onMouseDown={keep}>
                      <Icon name="close" size={12} />
                    </ComboboxChipRemove>
                  </ComboboxChip>
                ))
              }
            </ComboboxValue>
            {input}
          </ComboboxChips>
        ) : (
          input
        )}
        <ComboboxTrigger className="combo-open" aria-label={`Show ${name}`}>
          <Icon name="chevron-down" />
        </ComboboxTrigger>
      </div>
      <ComboboxContent className="menu is-options" anchor={field} sideOffset={4}>
        <ComboboxEmpty className="menu-none">{none}</ComboboxEmpty>
        <ComboboxList>
          {options.map((o) => (
            <ComboboxItem key={o.value} className="mi" value={o.value} label={o.label} disabled={o.disabled}>
              <span className="mi-text">
                <ComboboxItemText />
              </span>
              <ComboboxItemIndicator className="mi-check">
                <Icon name="check" />
              </ComboboxItemIndicator>
            </ComboboxItem>
          ))}
        </ComboboxList>
      </ComboboxContent>
    </>
  );
  return picks.multiple ? (
    <Root multiple autoHighlight value={picks.value} itemToLabel={labelOf} disabled={disabled} onValueChange={(to: string[]) => picks.onChange(to)}>
      {inside}
    </Root>
  ) : (
    <Root autoHighlight value={picks.value} itemToLabel={labelOf} disabled={disabled} onValueChange={(to: string | null) => picks.onChange(to)}>
      {inside}
    </Root>
  );
}
