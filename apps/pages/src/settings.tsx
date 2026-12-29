// The page's settings, in the kit's panel beside it, as Canvas has its own. How the page itself is set is the file's, the
// same for everyone on it, and only who can change the page has it here. The rest is how this person likes pages, on this device.
import { ChoiceField, Panel, Switch } from "alto-ui/kit";
import { setDark, useDark } from "alto-ui/kit/theme";
import type { ReactNode } from "react";
import { COLORS, FONTS, SPACINGS, type Edit, type Page, type PageLook } from "../shared/doc";
import { SIZES, WIDTHS, type Prefs } from "./prefs";

const FONT_NAMES = { serif: "Serif", mono: "Mono" } as const;
const SPACING_NAMES = { tight: "Tight", loose: "Loose" } as const;
const cap = (word: string) => word[0]!.toUpperCase() + word.slice(1);
/** The plain one of a choice, which the file keeps as nothing. */
const PLAIN = "plain";
const swatch = (color: string) => <span className="swatch" style={{ background: color === PLAIN ? "var(--surface)" : `var(--bg-${color})` }} />;

const Part = ({ name, about, children }: { name: string; about?: string; children: ReactNode }) => (
  <section className="panel-part">
    <div className="panel-name">
      <h3>{name}</h3>
    </div>
    {children}
    {about && <p className="panel-none">{about}</p>}
  </section>
);
const Named = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="panel-named">
    <span>{name}</span>
    {children}
  </div>
);
const On = ({ name, on, onChange }: { name: string; on: boolean; onChange: (on: boolean) => void }) => (
  <label className="panel-switch">
    {name}
    <Switch label={name} on={on} onChange={onChange} />
  </label>
);

export function Settings({ size, page, facts, canEdit, prefs, onEdit, onPrefs, onClear, onDelete, onClose }: {
  /** How wide it is beside the page, and may be made. */
  size: { width: number; usually: number; most: number; onWidth: (width: number) => void };
  page: Page;
  /** What there is to say about the page, a name and a value each. */
  facts: readonly (readonly [string, string])[];
  canEdit: boolean;
  prefs: Prefs;
  onEdit: (edit: Edit) => void;
  onPrefs: (change: Partial<Prefs>) => void;
  /** Undefined with nothing on the page to clear. */
  onClear?: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const dark = useDark();
  const { look } = page;
  const set = (change: NonNullable<Edit["look"]>) => onEdit({ look: change });
  const choice = <K extends "font" | "spacing" | "paper">(key: K, label: string, options: { value: NonNullable<PageLook[K]>; label: string }[], media?: (value: string) => ReactNode) => (
    <Named name={label}>
      <ChoiceField
        label={label}
        value={(look[key] ?? PLAIN) as string}
        options={[{ value: PLAIN, label: "Default" }, ...options].map((o) => ({ ...o, ...(media && { media: media(o.value) }) }))}
        onChange={(to) => set({ [key]: to === PLAIN ? null : to })}
      />
    </Named>
  );
  return (
    <Panel
      name="Settings"
      {...size}
      onClose={onClose}
      // What empties the page or takes it away.
      foot={
        <>
          {canEdit && (
            <button type="button" className="outline-btn" aria-disabled={!onClear || undefined} onClick={onClear}>
              Clear page
            </button>
          )}
          <button type="button" className="outline-btn is-danger" onClick={onDelete}>
            Delete page
          </button>
        </>
      }
    >
      {canEdit && (
        <Part name="This page" about="The same for everyone on the page.">
          <div className="panel-two">
            {choice("font", "Font", FONTS.map((f) => ({ value: f, label: FONT_NAMES[f] })))}
            {choice("spacing", "Spacing", SPACINGS.map((s) => ({ value: s, label: SPACING_NAMES[s] })))}
            {choice("paper", "Background", COLORS.map((c) => ({ value: c, label: cap(c) })), swatch)}
          </div>
          <On name="Number the headings" on={!!look.numbers} onChange={(on) => set({ numbers: on || null })} />
          <On name="Center the title" on={!!look.center} onChange={(on) => set({ center: on || null })} />
          <On name="Show details" on={page.details} onChange={(details) => onEdit({ details })} />
          <On name="Skill for agents" on={page.skill !== null} onChange={(on) => onEdit({ skill: on ? "" : null })} />
        </Part>
      )}
      <Part name="Reading">
        <div className="panel-two">
          <Named name="Text size">
            <ChoiceField label="Text size" value={prefs.size} options={[...SIZES]} onChange={(size) => onPrefs({ size })} />
          </Named>
          <Named name="Width">
            <ChoiceField label="Width" value={prefs.width} options={[...WIDTHS]} onChange={(width) => onPrefs({ width })} />
          </Named>
        </div>
        <On name="Headings at the side" on={prefs.rail} onChange={(rail) => onPrefs({ rail })} />
        <On name="Other people's cursors" on={prefs.carets} onChange={(carets) => onPrefs({ carets })} />
        <On name="Comments on the page" on={prefs.marks} onChange={(marks) => onPrefs({ marks })} />
      </Part>
      {canEdit && (
        <Part name="Writing">
          <On name="Check spelling" on={prefs.spell} onChange={(spell) => onPrefs({ spell })} />
          <On name="Markdown as you type" on={prefs.markdown} onChange={(markdown) => onPrefs({ markdown })} />
        </Part>
      )}
      <Part name="Look" about={canEdit ? "Reading, Writing and Look are only yours, on this device." : "These are only yours, on this device."}>
        <On name="Glass" on={prefs.glass} onChange={(glass) => onPrefs({ glass })} />
        <On name="Dark theme" on={dark} onChange={setDark} />
      </Part>
      <Part name="About">
        <dl className="facts">
          {facts.map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </Part>
    </Panel>
  );
}
