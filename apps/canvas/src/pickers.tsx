// The small controls a look is chosen with, wherever it is chosen: over the selection (style-bar.tsx), for the tool
// in hand (tools.tsx) and for what new items start as (settings.tsx). Colors are the board's inks, by name.
import { CircleIcon, DiamondIcon, HexagonIcon, PentagonIcon, RectangleHorizontalIcon, SquareIcon, StarIcon, TriangleIcon } from "@hugeicons/core-free-icons";
import { ChoiceField, Icon, NumberField, Pop, Tip, type AnyIcon } from "alto-ui/kit";
import { radioKeys } from "alto-ui/keys";
import type { ReactNode } from "react";
import { COLORS, FONTS, HEADS, ROUTES, type Fill, type Font, type Head, type Route, type Shape } from "../shared/board";
import { fillOf } from "./items";

const cap = (word: string) => word[0]!.toUpperCase() + word.slice(1);
/** A color as a person calls it. */
export const colorName = (color: string) => (color === "none" ? "None" : color === "auto" ? "Automatic" : color.endsWith("-soft") ? `Soft ${color.slice(0, -5)}` : cap(color));
/** A color as it is painted in a swatch. */
export const paint = (color: string) => (color === "none" ? undefined : color === "auto" ? "linear-gradient(135deg, var(--ink) 50%, var(--surface) 50%)" : fillOf(color as Fill));

export const SHAPE_ICONS: Record<Shape, AnyIcon> = { rect: SquareIcon, round: RectangleHorizontalIcon, ellipse: CircleIcon, triangle: TriangleIcon, diamond: DiamondIcon, pentagon: PentagonIcon, hexagon: HexagonIcon, star: StarIcon };
export const SHAPE_NAMES: Record<Shape, string> = { rect: "Rectangle", round: "Rounded rectangle", ellipse: "Ellipse", triangle: "Triangle", diamond: "Diamond", pentagon: "Pentagon", hexagon: "Hexagon", star: "Star" };
const ROUTE_NAMES: Record<Route, string> = { straight: "Straight", elbow: "Elbow", curve: "Curved" };
const HEAD_NAMES: Record<Head, string> = { none: "None", arrow: "Arrow", dot: "Dot" };
const FONT_NAMES: Record<Font, string> = { sans: "Sans", serif: "Serif", mono: "Mono" };

/** The fills as they are offered, an ink under its soft sheet: nothing, the sheets, then the paper and the inks. */
export const FILL_ROWS: readonly Fill[] = ["none", ...COLORS.map((c) => `${c}-soft` as const), "paper", ...COLORS];
/** The soft sheets: what a note is made of. */
export const SHEETS: readonly Fill[] = COLORS.map((c) => `${c}-soft` as const);

/** A field under its name. */
export const Named = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="panel-named">
    <span>{name}</span>
    {children}
  </div>
);

/** Colors to choose one of, as dots: the one in use has a navy ring. `value` undefined: none of them, or several. `onDone`: after a press on one, which an arrow key's choice isn't. */
export function Swatches<T extends string>({ label, value, options, onChange, onDone }: { label: string; value: T | undefined; options: readonly T[]; onChange: (value: T) => void; onDone?: () => void }) {
  const stop = value && options.includes(value) ? value : options[0];
  return (
    <div className="cv-swatches" role="radiogroup" aria-label={label} onKeyDown={(e) => radioKeys(e, (i) => onChange(options[i]!))}>
      {options.map((o) => (
        <Tip key={o} label={colorName(o)}>
          <button type="button" role="radio" tabIndex={o === stop ? 0 : -1} aria-checked={o === value} aria-label={colorName(o)} data-none={o === "none" || undefined} onMouseDown={(e) => e.preventDefault()} onClick={() => (onChange(o), onDone?.())}>
            <span style={{ background: paint(o) }} />
          </button>
        </Tip>
      ))}
    </div>
  );
}

/** A color in a field, which opens its swatches. */
export function ColorField<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly T[]; onChange: (value: T) => void }) {
  return (
    <Pop
      label={label}
      align="end"
      offset={2}
      trigger={
        <button type="button" className="field" aria-label={`${label}: ${colorName(value)}`}>
          <span className="swatch" data-none={value === "none" || undefined} style={{ background: paint(value) }} />
          <span className="field-text">{colorName(value)}</span>
          <Icon name="chevron-down" />
        </button>
      }
    >
      {(close) => (
        <div className="cv-pop">
          <Swatches label={label} value={value} options={options} onChange={onChange} onDone={close} />
        </div>
      )}
    </Pop>
  );
}

export const WidthField = ({ value, wide, onChange }: { value: number | undefined; wide?: boolean; onChange: (value: number) => void }) => (
  <NumberField label="Width" value={value} unit="px" min={0.5} max={64} options={(wide ? [8, 12, 18, 24, 32, 48] : [1, 2, 3, 4, 6, 8, 12]).map((n) => ({ value: n, label: `${n} px` }))} onChange={onChange} />
);
export const RouteField = ({ value, onChange }: { value: Route | undefined; onChange: (value: Route) => void }) => <ChoiceField label="Path" value={value} options={ROUTES.map((r) => ({ value: r, label: ROUTE_NAMES[r] }))} onChange={onChange} />;
export const HeadField = ({ label, value, onChange }: { label: string; value: Head | undefined; onChange: (value: Head) => void }) => <ChoiceField label={label} value={value} options={HEADS.map((h) => ({ value: h, label: HEAD_NAMES[h] }))} onChange={onChange} />;
export const FontField = ({ value, onChange }: { value: Font | undefined; onChange: (value: Font) => void }) => <ChoiceField label="Font" value={value} options={FONTS.map((f) => ({ value: f, label: FONT_NAMES[f] }))} onChange={onChange} />;
