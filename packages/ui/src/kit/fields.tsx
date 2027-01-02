import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { commitFirst, composing, escapes } from "../input/keys";
import { fieldNumber } from "../text/typed-number";
import { useInField, useName } from "./field";
import { Icon, type AnyIcon } from "./icons";
import { Menu, Item } from "./menu";

/** For the `onMouseDown` of a field whose `onFocus` selects what is in it: Safari would put the caret where the press lands instead. */
export function selectAll(e: MouseEvent<HTMLInputElement>) {
  if (e.currentTarget === document.activeElement || matchMedia("(pointer: coarse)").matches) return;
  e.preventDefault();
  e.currentTarget.focus();
}

/**
 * A number in a field, with its unit after it and, with `options`, a menu of the usual ones. What is typed is taken on
 * Enter and when the field is left or goes; up and down arrows step it (by ten with Shift). `value` undefined: there is none, or several.
 */
export function NumberField({ label: own, value, unit, min = 0, max = 10_000, options, before, readOnly, onChange }: {
  label?: string;
  value: number | undefined;
  unit?: string;
  min?: number;
  max?: number;
  options?: { value: number; label: string; end?: string }[];
  before?: ReactNode;
  readOnly?: boolean;
  onChange: (value: number) => void;
}) {
  const label = useName(own);
  const shown = value === undefined ? "" : String(Math.round(value * 100) / 100);
  const [draft, setDraft] = useState<string>();
  // The same, for a field that goes before the next draw: what is typed is taken once.
  const held = useRef(draft);
  const put = (next?: string) => setDraft((held.current = next));
  const input = useRef<HTMLInputElement>(null);
  const take = (text: string) => {
    // Text that isn't a number changes nothing.
    const n = fieldNumber(text);
    put(undefined);
    if (Number.isFinite(n) && text !== shown) onChange(Math.min(max, Math.max(min, n)));
  };
  const latest = useRef(take);
  latest.current = take;
  useEffect(() => () => {
    if (held.current !== undefined) latest.current(held.current);
  }, []);
  const onKeyDown = (e: KeyboardEvent) => {
    if (composing(e) || (e.key === "Enter" && commitFirst(e))) return;
    if (e.key === "Enter") {
      take(draft ?? shown);
      input.current?.select();
    } else if (escapes(e)) {
      // Gone before the field is left, which takes what is typed.
      flushSync(() => put(undefined));
      // In a popup the key goes on, and closes that.
      if (input.current?.closest("[popover]")) return;
      input.current?.blur();
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      // Read as Enter reads it. With no value, several, or text that isn't a number, there is nothing to step from.
      const from = fieldNumber(text);
      if (Number.isFinite(from) && !readOnly) onChange(Math.min(max, Math.max(min, from + (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 10 : 1))));
      put(undefined);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const text = draft ?? shown;
  const named = useInField({ ref: input, "aria-label": label });
  return (
    <div className="field">
      {before && <span className="field-unit">{before}</span>}
      {/* As wide as its number, so the unit stands right after it. */}
      <input
        {...named}
        inputMode="decimal"
        readOnly={readOnly}
        value={text}
        placeholder="—"
        style={unit && text ? { flex: "none", width: `${text.length + 0.2}ch` } : undefined}
        onChange={(e) => put(e.target.value)}
        onMouseDown={selectAll}
        onFocus={(e) => e.target.select()}
        onBlur={() => draft !== undefined && take(draft)}
        onKeyDown={onKeyDown}
      />
      {unit && text && (
        <span className="field-unit" onMouseDown={(e) => (e.preventDefault(), input.current?.focus())}>
          {unit}
        </span>
      )}
      {unit && <span style={{ flex: 1 }} onMouseDown={(e) => (e.preventDefault(), input.current?.focus())} />}
      {options && (
        <Menu
          label={label}
          align="end"
          offset={2}
          trigger={
            <button type="button" className="field-open" aria-label={`${label} choices`}>
              <Icon name="chevron-down" />
            </button>
          }
        >
          {options.map((o) => (
            <Item key={o.value} end={o.end} checked={o.value === value && o.end === undefined} onSelect={() => onChange(o.value)}>
              {o.label}
            </Item>
          ))}
        </Menu>
      )}
    </div>
  );
}

/** A choice from a menu, in a field. */
export function ChoiceField<T extends string>({ label: own, value, text, icon, options, onChange }: { label?: string; value: T | undefined; text?: ReactNode; icon?: AnyIcon; options: { value: T; label: string; icon?: AnyIcon; media?: ReactNode; style?: CSSProperties }[]; onChange: (value: T) => void }) {
  const label = useName(own);
  const picked = options.find((o) => o.value === value);
  const chosen = picked?.label;
  const named = useInField({ "aria-label": `${label}: ${chosen ?? "mixed"}` });
  return (
    <Menu
      label={label}
      align="end"
      offset={2}
      trigger={
        <button type="button" className="field" {...named}>
          {/* What the choices have beside them, the field has too, unless it has an icon of its own. */}
          {icon ? <Icon name={icon} size={16} /> : picked?.media}
          <span className="field-text">{text ?? chosen ?? "Mixed"}</span>
          <Icon name="chevron-down" />
        </button>
      }
    >
      {options.map((o) => (
        <Item key={o.value} icon={o.icon} media={o.media} checked={o.value === value} style={o.style} onSelect={() => onChange(o.value)}>
          {o.label}
        </Item>
      ))}
    </Menu>
  );
}
