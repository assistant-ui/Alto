import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Icon, type IconName } from "./icons";
import { commitFirst, composing, escapes, radioKeys } from "alto-ui/keys";
import { Select } from "alto-ui";
import { fieldNumber } from "alto-ui/typed-number";

/**
 * Ends typing in a field (a property's, a layer's name): blurred, its onBlur commits what was typed. For what comes while
 * the field still has the focus and reads or changes the document or the selection: a button's click (useKeyboard cancels
 * its mousedown) and a press on the canvas (the focus moves only after it).
 */
export function endTyping() {
  const el = document.activeElement;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) el.blur();
}

export function IconButton({
  icon,
  label,
  onClick,
  pressed,
  disabled,
  className = "",
}: {
  icon: IconName;
  label: string;
  onClick: (e: MouseEvent) => void;
  pressed?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex size-7 shrink-0 items-center justify-center rounded-md text-fg hover:bg-hover disabled:pointer-events-none disabled:opacity-35 aria-pressed:bg-mark aria-pressed:text-mark-foreground ${className}`}
    >
      <Icon name={icon} />
    </button>
  );
}

/** `disabled` turns off every control in it: the fields are only read. */
export function Section({ title, action, disabled, children }: { title: string; action?: ReactNode; disabled?: boolean; children?: ReactNode }) {
  return (
    <section className="border-b border-line px-3 py-2.5" aria-label={title}>
      <div className="mb-1.5 flex h-7 items-center justify-between">
        <h3 className="text-[11px] font-semibold text-fg">{title}</h3>
        {action}
      </div>
      {children && (
        <fieldset disabled={disabled} className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0">
          {children}
        </fieldset>
      )}
    </section>
  );
}

function format(value: number | "mixed", decimals: number): string {
  if (value === "mixed") return "";
  return String(Math.round(value * 10 ** decimals) / 10 ** decimals);
}

/**
 * A compact number input. Enter or blur commits what was typed, Escape drops it; arrow keys step (Shift = 10);
 * dragging the label scrubs, previewing until release, Escape or the field's own end (`onCancel` ends a preview that commits nothing).
 */
export function NumberField({
  label,
  short,
  value,
  onCommit,
  onPreview,
  onCancel,
  min,
  max,
  decimals = 2,
  suffix,
  disabled,
}: {
  label: string;
  short: ReactNode;
  value: number | "mixed";
  onCommit: (value: number) => void;
  onPreview?: (value: number) => void;
  onCancel?: () => void;
  min?: number;
  max?: number;
  decimals?: number;
  suffix?: string;
  disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const live = format(value, decimals);
  // Restoring the text seen before typing must not round the stored value.
  const shown = useRef(live);
  useLayoutEffect(() => {
    if (draft !== null) return;
    shown.current = live;
    if (input.current === document.activeElement) input.current?.select();
  }, [live, draft]);
  // A drag goes on with the field as it is by then: its paint may have another place (PaintSection).
  const handlers = useRef({ onPreview, onCommit, onCancel });
  handlers.current = { onPreview, onCommit, onCancel };
  const cancelled = useRef(false);
  const clamp = (v: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v));
  const readDraft = () => {
    if (draft === null || draft === shown.current) return;
    const parsed = fieldNumber(draft);
    if (Number.isFinite(parsed) && parsed !== value) return clamp(parsed);
  };
  const commitDraft = () => {
    setDraft(null);
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    const typed = readDraft();
    if (typed !== undefined) onCommit(typed);
  };

  // The layer can go while its label is dragged, and the field with it.
  const endScrub = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => endScrub.current?.(), []);
  const scrub = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (disabled || value === "mixed" || endScrub.current) return;
    e.preventDefault();
    const startX = e.clientX;
    const target = e.currentTarget;
    // Blur commits any typed value before the drag continues from it.
    const start = readDraft() ?? value;
    input.current?.blur();
    let latest = start;
    target.setPointerCapture(e.pointerId);
    const onMove = (ev: PointerEvent) => {
      latest = clamp(Math.round(start + (ev.clientX - startX) * (ev.shiftKey ? 10 : 1)));
      handlers.current.onPreview?.(latest);
    };
    const onUp = (ev?: Event) => {
      endScrub.current = undefined;
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onUp);
      target.removeEventListener("pointercancel", onUp);
      window.removeEventListener("keydown", onKey, true);
      if (ev?.type === "pointerup" && latest !== start) handlers.current.onCommit(latest);
      else handlers.current.onCancel?.();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      onUp(ev);
    };
    endScrub.current = onUp;
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onUp);
    target.addEventListener("pointercancel", onUp);
    window.addEventListener("keydown", onKey, true);
  };

  return (
    <label className="flex h-7 min-w-0 items-center rounded-md bg-field text-[11px] focus-within:outline-2 focus-within:outline-mark hover:outline hover:outline-line has-disabled:pointer-events-none">
      <span onPointerDown={scrub} className="flex h-full w-6 shrink-0 cursor-ew-resize touch-pan-y items-center justify-center text-dim select-none" aria-hidden="true">
        {short}
      </span>
      <input
        aria-label={label}
        disabled={disabled}
        ref={input}
        inputMode="decimal"
        value={draft ?? live}
        placeholder={value === "mixed" ? "Mixed" : undefined}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={commitDraft}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !composing(e) && !commitFirst(e)) e.currentTarget.blur();
          if (escapes(e)) {
            cancelled.current = true;
            e.currentTarget.blur();
          }
          // From what is typed, as the label's drag.
          const from = readDraft() ?? value;
          if ((e.key === "ArrowUp" || e.key === "ArrowDown") && from !== "mixed") {
            e.preventDefault();
            const next = clamp(from + (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 10 : 1));
            setDraft(null);
            onCommit(next);
          }
        }}
        className="h-full w-full min-w-0 bg-transparent pr-1.5 tabular-nums outline-none placeholder:text-dim"
      />
      {suffix && <span className="pr-2 text-dim">{suffix}</span>}
    </label>
  );
}

/**
 * A native color picker whose live changes preview and whose final pick commits once. It stays the same input through a
 * pick: its preview changes `color`, and an input made anew for it would leave the pick's final change on the old one.
 */
export function ColorSwatch({ label, color, disabled, onPreview, onCommit, onCancel }: { label: string; color: string; disabled?: boolean; onPreview: (color: string) => void; onCommit: (color: string) => void; onCancel: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const handlers = useRef({ onPreview, onCommit, onCancel });
  handlers.current = { onPreview, onCommit, onCancel };
  // A color from elsewhere (an undo, the hex field, someone else) shows in it.
  useEffect(() => {
    if (ref.current && ref.current.value !== color.toLowerCase()) ref.current.value = color;
  }, [color]);
  useEffect(() => {
    const input = ref.current;
    if (!input) return;
    let picking = false;
    const onInput = () => {
      picking = true;
      handlers.current.onPreview(input.value);
    };
    const onChange = () => {
      picking = false;
      handlers.current.onCommit(input.value);
    };
    input.addEventListener("input", onInput);
    input.addEventListener("change", onChange);
    return () => {
      input.removeEventListener("input", onInput);
      input.removeEventListener("change", onChange);
      // Its paint can go in the middle of a pick, and the field with it: the preview would stay.
      if (picking) handlers.current.onCancel();
    };
  }, []);
  return (
    <input
      ref={ref}
      type="color"
      disabled={disabled}
      aria-label={label}
      defaultValue={color}
      className="size-5 shrink-0 cursor-pointer disabled:pointer-events-none rounded-sm border border-line bg-transparent p-0 [&::-moz-color-swatch]:rounded-sm [&::-moz-color-swatch]:border-0 [&::-webkit-color-swatch]:rounded-sm [&::-webkit-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0"
    />
  );
}

/** Hex text input; commits a valid #rrggbb on Enter or blur. */
export function HexField({ label, color, readOnly, onCommit }: { label: string; color: string; readOnly?: boolean; onCommit: (color: string) => void }) {
  const shown = color.replace("#", "").toUpperCase();
  const [draft, setDraft] = useState<string | null>(null);
  /** As the field was entered: left as it was, it puts nothing over a color somebody picked meanwhile. */
  const from = useRef(shown);
  const commit = () => {
    if (draft === from.current) return setDraft(null);
    const hex = (draft ?? "").trim().replace(/^#/, "");
    setDraft(null);
    const full = /^[0-9a-f]{3}$/i.test(hex) ? hex.replace(/./g, "$&$&") : hex;
    if (/^[0-9a-f]{6}$/i.test(full) && full.toLowerCase() !== shown.toLowerCase()) onCommit(`#${full.toLowerCase()}`);
  };
  return (
    <input
      aria-label={label}
      value={draft ?? shown}
      readOnly={readOnly}
      onFocus={(e) => {
        setDraft((from.current = shown));
        e.currentTarget.select();
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && !composing(e) && !commitFirst(e) && e.currentTarget.blur()}
      className="h-7 w-full min-w-0 rounded-md bg-transparent px-1.5 font-mono text-[11px] uppercase hover:outline hover:outline-line focus-visible:outline-2 focus-visible:outline-mark"
    />
  );
}

export function SelectField<T extends string | number>({ label, value, options, onChange }: { label: string; value: T | "mixed"; options: { value: T; label: string }[]; onChange: (value: T) => void }) {
  return (
    // The panel's field look (as NumberField's and HexField's) on Alto's select, which brings the chevron and the list.
    <Select
      size="sm"
      aria-label={label}
      value={value === "mixed" ? "" : String(value)}
      onChange={(e) => {
        const option = options.find((o) => String(o.value) === e.target.value);
        if (option) onChange(option.value);
      }}
      className="w-full rounded-md border-0 bg-field pl-1.5 text-[11px] text-fg hover:bg-field hover:outline hover:outline-line open:bg-field focus-visible:ring-0 focus-visible:outline-2 focus-visible:outline-mark"
    >
      {value === "mixed" && <option value="">Mixed</option>}
      {options.map((o) => (
        <option key={String(o.value)} value={String(o.value)}>
          {o.label}
        </option>
      ))}
    </Select>
  );
}

/** A row of mutually exclusive icon buttons. */
export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T | "mixed"; options: { value: T; label: string; icon: IconName }[]; onChange: (value: T) => void }) {
  const stop = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={(e) => radioKeys(e, (i) => onChange(options[i]!.value))} className="flex h-7 rounded-md bg-field p-0.5">
      {options.map((o, i) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          tabIndex={i === stop ? 0 : -1}
          aria-checked={value === o.value}
          aria-label={o.label}
          title={o.label}
          onClick={() => onChange(o.value)}
          className="flex flex-1 items-center justify-center rounded-[5px] text-dim hover:text-fg disabled:pointer-events-none aria-checked:bg-panel aria-checked:text-fg aria-checked:shadow-sm"
        >
          <Icon name={o.icon} />
        </button>
      ))}
    </div>
  );
}
