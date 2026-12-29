// The kit's fields (packages/ui/src/kit/controls/fields.tsx, kit.css .field) in the shell: a name over a field, and a
// choice from a menu in one, on the shell's own menu.
import { useId, useState, type ReactNode } from "react";
import { Icon } from "./icon";
import { Menu } from "./menu";
import { Skeleton } from "./skeleton-reveal";

export const fieldLabel = "text-ui leading-ui text-kit-ink-2";
/** Larger words for a finger, or an iPhone enlarges the page around it. */
export const field = "flex items-center gap-2 w-full h-8 min-w-0 m-0 py-0 px-[9px] border-0 rounded-[10px] bg-kit-surface text-kit-ink text-ui leading-ui [font-family:inherit] font-normal text-left outline-none [box-shadow:inset_0_0_0_1px_color-mix(in_srgb,var(--fg)_12%,transparent)] pointer-coarse:text-[length:16px]";
/** What such a field's value is refused with, under it, and the look of the field meanwhile (`aria-invalid`), as the kit's ErrorShake has them (packages/ui/src/kit/motion.css). */
export const fieldProblem = "m-0 text-[12px] leading-[16px] text-(color:--kit-danger-ink) [animation:field-error-in_250ms_var(--kit-ease)_both] motion-reduce:[animation:none]!";
export const invalid = "[&&]:[&:is([aria-invalid],:has([aria-invalid]))]:bg-kit-danger-soft [&&]:[&:is([aria-invalid],:has([aria-invalid]))]:text-(color:--kit-danger-ink) [&:is([aria-invalid],:has([aria-invalid]))]:[box-shadow:inset_0_0_0_1px_var(--kit-danger-ink)]! [&_[aria-invalid]]:text-inherit!";
/** Shakes a field once: what is in it was refused. */
export function shake(field: HTMLElement) {
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) field.animate([0, -8, 8, -6, 6, 0].map((x) => ({ transform: `translateX(${x}px)` })), { duration: 400, easing: "ease-in-out" });
}

/** The input in a field that has more than it: a click anywhere in the field types. */
export const fieldInput = "flex-1 min-w-0 h-full m-0 p-0 border-0 rounded-none bg-transparent text-inherit [font:inherit] outline-none placeholder:text-kit-ink-2";

/** The kit's field in a row of settings (settings.css): a pill as wide as what is in it, over any look the buttons around it have. */
export const rowField = "[&&]:inline-flex items-center gap-1.5 max-w-full min-w-0 [&&]:h-8 m-0 [&&]:py-0 [&&]:pl-3 [&&]:pr-2.5 [&&]:border-0 [&&]:rounded-full [&&]:bg-kit-surface [&&]:text-kit-ink text-ui leading-ui [font-family:inherit] font-normal text-left outline-none! [box-shadow:inset_0_0_0_1px_color-mix(in_srgb,var(--fg)_12%,transparent)]";

/** ChoiceField in such a row, which names it (kit/settings.tsx SettingsRow). */
export function RowChoice({ label, media, text, disabled, children }: { label: string; media?: ReactNode; text: string; disabled?: boolean; children: ReactNode }) {
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  return (
    <>
      <button type="button" className={`${rowField} cursor-pointer disabled:cursor-default disabled:opacity-60 [&&]:[&:is(:hover,:focus-visible,[aria-expanded='true']):not(:disabled)]:bg-kit-hover [&_svg]:flex-none [--icon:16px]`} disabled={disabled} aria-label={`${label}: ${text}`} aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)}>
        {media}
        <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">{text}</span>
        <Icon name="arrow-down-01" size={14} />
      </button>
      {menu && (
        <Menu label={label} anchor={menu} align="end" onClose={() => setMenu(null)}>
          {children}
        </Menu>
      )}
    </>
  );
}

/** `text`: what is chosen, with its picture; undefined while the choices load. `children`: the menu's rows. */
export function ChoiceField({ label, media, text, children }: { label: string; media?: ReactNode; text: string | undefined; children: ReactNode }) {
  const id = useId();
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <span id={`${id}-label`} className={fieldLabel}>{label}</span>
      <button type="button" className={`${field} outline-none! cursor-pointer disabled:cursor-default [&:is(:hover,:focus-visible,[aria-expanded='true']):not(:disabled)]:bg-kit-hover [&_svg]:flex-none [--icon:18px]`} disabled={text === undefined} aria-labelledby={`${id}-label ${id}-at`} aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)}>
        {text !== undefined && media}
        <span id={`${id}-at`} className="flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">{text ?? <Skeleton width={96} />}</span>
        <Icon name="arrow-down-01" size={14} />
      </button>
      {menu && (
        <Menu label={label} anchor={menu} align="start" onClose={() => setMenu(null)}>
          {children}
        </Menu>
      )}
    </div>
  );
}
