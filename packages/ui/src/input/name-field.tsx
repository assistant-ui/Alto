// A name edited where it stands (alto-ui/name-field).
import { useRef, type ComponentProps, type ComponentType } from "react";
import { commitFirst, composing, escapes } from "./keys";

/**
 * The input in a name's place while it is renamed. Enter, or leaving it, gives the new name to `onName`; Escape, an empty
 * name and the one it opened with give none, so that a name somebody else gave meanwhile stays. `onClose` comes first,
 * once: take the field away then. `key`: a key closed it, and the focus goes with the field. `as`: another input, such as the app's own.
 */
export function NameField({ as: Input = "input", name, onName, onClose, onKeyDown, ...props }: Omit<ComponentProps<"input">, "value" | "defaultValue" | "onBlur" | "name"> & {
  as?: "input" | ComponentType<ComponentProps<"input">>;
  name: string;
  onName: (name: string) => void;
  onClose: (key: boolean) => void;
}) {
  const opened = useRef(name);
  const closed = useRef(false);
  const close = (text: string, key: boolean) => {
    if (closed.current) return;
    closed.current = true;
    onClose(key);
    const next = text.trim();
    if (next && next !== opened.current.trim()) onName(next);
  };
  return (
    <Input
      autoFocus
      autoComplete="off"
      defaultValue={opened.current}
      onFocus={(e) => e.currentTarget.select()}
      {...props}
      onBlur={(e) => close(e.currentTarget.value, false)}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (e.key === "Enter" && !composing(e) && !commitFirst(e)) {
          e.preventDefault();
          close(e.currentTarget.value, true);
        } else if (escapes(e)) close(opened.current, true);
      }}
    />
  );
}
