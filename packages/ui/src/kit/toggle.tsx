import { Toggle as Root, ToggleGroup as Group, ToggleIcon } from "@ui-sdk/react/toggle";
import { createContext, useContext, useState, type ReactNode } from "react";
import { cx } from "./cx";
import { Icon, type AnyIcon } from "./icons";
import { Tip } from "./overlays/tip";
import "./toggle.css";

const InGroup = createContext(false);

/** A button that stays pressed, such as Pin or Bold. Its words stay the same; alone, its icon fills with a pop. With an `icon` only, `label` is its name. In a `ToggleGroup` it has a `value` in place of `on`. */
export function Toggle({ label, icon, on, value, disabled, onChange, children }: { label?: string; icon?: AnyIcon; on?: boolean; value?: string; disabled?: boolean; onChange?: (on: boolean) => void; children?: ReactNode }) {
  const grouped = useContext(InGroup);
  // Only a press pops: one that opens pressed just shows.
  const [pressed, setPressed] = useState(false);
  const button = (
    <Root
      className={cx("toggle", !children && "is-icon", !grouped && !!icon && "is-filling", pressed && "is-popping")}
      aria-label={label}
      pressed={on}
      value={value}
      disabled={disabled}
      onPressedChange={(to) => {
        setPressed(true);
        onChange?.(to);
      }}
    >
      {icon && (
        <ToggleIcon>
          <Icon name={icon} size={16} />
        </ToggleIcon>
      )}
      {children}
    </Root>
  );
  return label && !children ? <Tip label={label}>{button}</Tip> : button;
}

/** `Toggle`s that belong together, one stop for Tab. `multiple`: any of them can be on at once; without it one at most. */
export const ToggleGroup = <T extends string>({ label, value, multiple, disabled, onChange, children }: { label: string; value: T[]; multiple?: boolean; disabled?: boolean; onChange: (value: T[]) => void; children: ReactNode }) => (
  <Group<T> className="toggle-group" aria-label={label} value={value} multiple={multiple} disabled={disabled} onValueChange={(to) => onChange(to)}>
    <InGroup.Provider value>{children}</InGroup.Provider>
  </Group>
);
