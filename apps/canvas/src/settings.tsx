// The settings, in a panel beside the board: the board's own (its ground, its grid, what snaps, and what a new item
// starts as), which are in the file and the same for everyone on it, and this device's, which stay here.
import { ChoiceField, NumberField, Panel, Switch } from "alto-ui/kit";
import { BACKGROUNDS, COLORS, GRIDS, SIZES, type Background, type Settings } from "../shared/board";
import { ColorField, FILL_ROWS, SHEETS, FontField, HeadField, Named, RouteField, WidthField } from "./pickers";

const GROUNDS: Record<Background, string> = { plain: "Plain", dots: "Dots", grid: "Grid", lines: "Lines" };

/** `canEdit`: the board's settings can be changed; a viewer has this device's alone. `count`: how many items the board has. */
export function SettingsPanel({ settings, canEdit, wheelZooms, count, onSet, onWheelZooms, onClear, onClose }: {
  settings: Settings;
  canEdit: boolean;
  wheelZooms: boolean;
  count: number;
  onSet: (fields: Partial<Settings>) => void;
  onWheelZooms: (on: boolean) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  return (
    <Panel name="Settings" onClose={onClose}>
      {canEdit && (
        <>
          <section className="panel-part">
            <div className="panel-name">
              <h3>Board</h3>
            </div>
            <div className="panel-two">
              <Named name="Background">
                <ChoiceField label="Background" value={settings.bg} options={BACKGROUNDS.map((b) => ({ value: b, label: GROUNDS[b] }))} onChange={(bg) => onSet({ bg })} />
              </Named>
              <Named name="Grid">
                <NumberField label="Grid" value={settings.grid} unit="px" min={4} max={200} options={GRIDS.map((n) => ({ value: n, label: `${n} px` }))} onChange={(grid) => onSet({ grid })} />
              </Named>
            </div>
            <label className="panel-switch">
              Snap to the grid
              <Switch label="Snap to the grid" on={settings.snap} onChange={(snap) => onSet({ snap })} />
            </label>
            <label className="panel-switch">
              Guides between items
              <Switch label="Guides between items" on={settings.guides} onChange={(guides) => onSet({ guides })} />
            </label>
          </section>
          <section className="panel-part">
            <div className="panel-name">
              <h3>New items start as</h3>
            </div>
            <div className="panel-two">
              <Named name="Pen">
                <ColorField label="Pen color" value={settings.penColor} options={COLORS} onChange={(penColor) => onSet({ penColor })} />
              </Named>
              <Named name="Width">
                <WidthField value={settings.penSize} onChange={(penSize) => onSet({ penSize })} />
              </Named>
              <Named name="Highlighter">
                <ColorField label="Highlighter color" value={settings.markerColor} options={COLORS} onChange={(markerColor) => onSet({ markerColor })} />
              </Named>
              <Named name="Width">
                <WidthField wide value={settings.markerSize} onChange={(markerSize) => onSet({ markerSize })} />
              </Named>
              <Named name="Shape fill">
                <ColorField label="Shape fill" value={settings.fill} options={FILL_ROWS} onChange={(fill) => onSet({ fill })} />
              </Named>
              <Named name="Outline">
                <ColorField label="Shape outline" value={settings.stroke} options={["none", ...COLORS]} onChange={(stroke) => onSet({ stroke })} />
              </Named>
              <Named name="Line">
                <ColorField label="Line color" value={settings.lineColor} options={COLORS} onChange={(lineColor) => onSet({ lineColor })} />
              </Named>
              <Named name="Width">
                <WidthField value={settings.strokeSize} onChange={(strokeSize) => onSet({ strokeSize })} />
              </Named>
              <Named name="Path">
                <RouteField value={settings.lineRoute} onChange={(lineRoute) => onSet({ lineRoute })} />
              </Named>
              <Named name="Arrow's end">
                <HeadField label="Arrow's end" value={settings.lineEnd} onChange={(lineEnd) => onSet({ lineEnd })} />
              </Named>
              <Named name="Text size">
                <NumberField label="Text size" value={settings.textSize} min={6} max={400} options={SIZES.map((n) => ({ value: n, label: String(n) }))} onChange={(textSize) => onSet({ textSize })} />
              </Named>
              <Named name="Font">
                <FontField value={settings.font} onChange={(font) => onSet({ font })} />
              </Named>
              <Named name="Sticky note">
                <ColorField label="Sticky note paper" value={settings.noteFill} options={SHEETS} onChange={(noteFill) => onSet({ noteFill })} />
              </Named>
            </div>
          </section>
        </>
      )}
      <section className="panel-part">
        <div className="panel-name">
          <h3>This device</h3>
        </div>
        <label className="panel-switch">
          The mouse wheel zooms
          <Switch label="The mouse wheel zooms" on={wheelZooms} onChange={onWheelZooms} />
        </label>
        <p className="panel-none">Off, it moves the board, and a pinch or Ctrl with the wheel zooms.</p>
      </section>
      {canEdit && (
        <section className="panel-part">
          <button type="button" className="outline-btn" aria-disabled={!count || undefined} onClick={count ? onClear : undefined}>
            Clear the board
          </button>
        </section>
      )}
    </Panel>
  );
}
