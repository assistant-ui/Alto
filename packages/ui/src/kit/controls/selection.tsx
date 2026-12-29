import { Checkbox as CheckboxRoot } from "@ui-sdk/react/checkbox";
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from "@ui-sdk/react/segmented-control";
import { useInField, useName } from "../field";
import { Icon, type AnyIcon } from "../icons";
import { cx } from "../cx";
import { keep } from "../keep";
import { Tip } from "../overlays/tip";

/** One choice of a few, on a grey track: its icons, or its words where it has none. One stop for Tab, where the arrow keys choose. `value` undefined: none is chosen. */
export function Segments<T extends string>({ label, value, options, onChange }: { label: string; value: T | undefined; options: { value: T; label: string; icon?: AnyIcon }[]; onChange: (value: T) => void }) {
  return (
    <SegmentedControl className={cx("seg", options.some((o) => !o.icon) && "is-words")} aria-label={label} value={value ?? null} onValueChange={(to: T | null) => to !== null && onChange(to)}>
      <SegmentedControlIndicator className="seg-thumb" />
      {options.map((o) =>
        o.icon ? (
          <Tip key={o.value} label={o.label}>
            <SegmentedControlItem value={o.value} aria-label={o.label} onMouseDown={keep}>
              <Icon name={o.icon} />
            </SegmentedControlItem>
          </Tip>
        ) : (
          <SegmentedControlItem key={o.value} value={o.value} onMouseDown={keep}>
            {o.label}
          </SegmentedControlItem>
        ),
      )}
    </SegmentedControl>
  );
}

/** One thing that is on or off. In a `Label`, which names it, it needs no `label`. */
export function Switch({ label, on, disabled, onChange }: { label?: string; on: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  const named = useInField({ "aria-label": useName(label) || undefined, disabled });
  return <button type="button" className="switch" role="switch" aria-checked={on} {...named} onClick={() => onChange(!on)} />;
}

/** One of several things that can be chosen, or, over them, all of them: `mixed` when only some are. In a `Label` it needs no `label`. A press leaves the focus where it is. */
export function Checkbox({ label, checked, mixed, disabled, tabIndex, onChange }: { label?: string; checked: boolean; mixed?: boolean; disabled?: boolean; tabIndex?: number; onChange: (checked: boolean) => void }) {
  return (
    <CheckboxRoot className="checkbox" aria-label={label} checked={mixed ? "indeterminate" : checked} disabled={disabled} tabIndex={tabIndex} onMouseDown={keep} onCheckedChange={(on) => onChange(on === true)}>
      <svg viewBox="0 0 12 12" width={12} height={12} aria-hidden>
        <path className="checkbox-tick" pathLength={1} d="M2.6 6.3 5 8.6l4.5-5.1" />
        <path className="checkbox-some" pathLength={1} d="M3 6h6" />
      </svg>
    </CheckboxRoot>
  );
}
