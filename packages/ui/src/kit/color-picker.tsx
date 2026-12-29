import { ColorPickerIcon } from "@hugeicons/core-free-icons";
import { convertColor, formatColor, type Color } from "@ui-sdk/core/color";
import { ColorPicker as Root, ColorPickerArea, ColorPickerAreaThumb, ColorPickerEyeDropper, ColorPickerInput, ColorPickerSlider, ColorPickerSliderThumb, ColorPickerSwatch, ColorPickerSwatches, ColorPickerSwatchItem, createColorPickerController } from "@ui-sdk/react/color-picker";
import { useState } from "react";
import { Icon } from "./icons";
import { ChoiceField, NumberField } from "./controls/fields";
import { Pop } from "./overlays/menu";
import { Tip } from "./overlays/tip";
import "./color-picker.css";

/** The ways to write a color in numbers: each channel's name, its most, and how many of the color's own units one of them is. */
const WAYS = {
  rgb: { space: "srgb", channels: [["Red", 255, 1 / 255], ["Green", 255, 1 / 255], ["Blue", 255, 1 / 255]] },
  hsl: { space: "hsl", channels: [["Hue", 360, 1], ["Saturation", 100, 1], ["Lightness", 100, 1]] },
} as const;
type Way = "hex" | keyof typeof WAYS;

/**
 * A color in a field: its swatch opens a picker, and its hex can be typed. In the picker it is a hex, or RGB or HSL in
 * numbers. `presets`: the usual ones, under it. `alpha`: it can be see-through, and its hex then has two more digits.
 * `readOnly`: it can be looked at and copied. `onSave` is after a drag ends, where `onChange` is all through it.
 */
export function ColorPicker({ label, value, presets, alpha, disabled, readOnly, onChange, onSave }: { label: string; value: string; presets?: string[]; alpha?: boolean; disabled?: boolean; readOnly?: boolean; onChange: (value: string) => void; onSave?: (value: string) => void }) {
  const [controller] = useState(createColorPickerController);
  const [way, setWay] = useState<Way>("hex");
  // A see-through one can be typed anywhere: without `alpha` it is taken as solid.
  const taken = (to: string) => (alpha ? to : to.slice(0, 7));
  const set = (to: Color) => {
    if (controller.setValue(formatColor(to))) onSave?.(taken(formatColor(to, "hex")));
  };
  const numbers = (color: Color) => {
    if (way === "hex") return <ColorPickerInput className="field" aria-label="Hex" spellCheck={false} />;
    const { space, channels } = WAYS[way];
    const now = convertColor(color, space);
    // A gray has no hue of its own, so it keeps the one the picker is at.
    if (space === "hsl") now.coords[0] ??= color.coords[0];
    return channels.map(([name, max, unit], i) => (
      <NumberField
        key={name}
        label={name}
        max={max}
        readOnly={readOnly}
        value={Math.round((now.coords[i] ?? 0) / unit)}
        onChange={(to) => set({ ...now, coords: now.coords.map((was, j) => (j === i ? to * unit : was)) as Color["coords"] })}
      />
    ));
  };
  return (
    <Root className="field color-field" aria-label={label} value={value} format="hex" disabled={disabled} readOnly={readOnly} controller={controller} onValueChange={(to) => onChange(taken(to))} onValueCommit={(to) => onSave?.(taken(to))}>
      {({ color }) => (
        <>
          <Pop
            label={label}
            className="color-pop"
            align="start"
            shift={-4}
            disabled={disabled}
            trigger={
              <button type="button" className="color-open" aria-label={`Pick ${label}`}>
                <ColorPickerSwatch className="color-swatch" />
              </button>
            }
          >
            <ColorPickerArea className="color-area">
              <ColorPickerAreaThumb className="color-thumb" />
            </ColorPickerArea>
            <div className="color-row">
              <Tip label="Pick from the screen">
                <ColorPickerEyeDropper className="ib" aria-label="Pick from the screen">
                  <Icon name={ColorPickerIcon} size={16} />
                </ColorPickerEyeDropper>
              </Tip>
              <div className="color-sliders">
                <ColorPickerSlider className="color-slider is-hue" channel="hue">
                  <ColorPickerSliderThumb className="color-thumb" />
                </ColorPickerSlider>
                {alpha && (
                  <ColorPickerSlider className="color-slider is-alpha" channel="alpha">
                    <ColorPickerSliderThumb className="color-thumb" aria-label="Opacity" />
                  </ColorPickerSlider>
                )}
              </div>
            </div>
            <div className="color-values">
              <ChoiceField label="Written as" value={way} options={[{ value: "hex", label: "Hex" }, { value: "rgb", label: "RGB" }, { value: "hsl", label: "HSL" }]} onChange={setWay} />
              {numbers(color)}
              {alpha && <NumberField label="Opacity" unit="%" max={100} readOnly={readOnly} value={Math.round(color.alpha * 100)} onChange={(to) => set({ ...color, alpha: to / 100 })} />}
            </div>
            {presets && (
              <ColorPickerSwatches className="color-presets" aria-label="Presets">
                {presets.map((preset) => (
                  <ColorPickerSwatchItem key={preset} className="color-swatch" value={preset} />
                ))}
              </ColorPickerSwatches>
            )}
          </Pop>
          <ColorPickerInput aria-label={`${label} hex`} spellCheck={false} />
        </>
      )}
    </Root>
  );
}
