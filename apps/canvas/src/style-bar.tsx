// What is over the selection: the look of what is picked (its shape, fill, outline, words, a line's path and ends),
// and what is done to it (copy, remove, its place in the pile, lining up, grouping, locking). It floats above what is
// picked, or under it where there is no room above, and stays in the window; on a phone it sits over the tools.
import { AlignBottomIcon, AlignHorizontalCenterIcon, AlignLeftIcon, AlignRightIcon, AlignTopIcon, AlignVerticalCenterIcon, Copy01Icon, DashedLine01Icon, DashedLine02Icon, Delete02Icon, DistributeHorizontalCenterIcon, DistributeVerticalCenterIcon, GroupItemsIcon, LayerBringForwardIcon, LayerBringToFrontIcon, LayerSendBackwardIcon, LayerSendToBackIcon, MoreHorizontalIcon, PencilEdit02Icon, Route01Icon, ShapesIcon, SolidLine01Icon, SquareLock02Icon, SquareUnlock02Icon, TextAlignCenterIcon, TextAlignLeftIcon, TextAlignRightIcon, TextBoldIcon, TextFontIcon, TextItalicIcon, UngroupItemsIcon } from "@hugeicons/core-free-icons";
import { IconButton, Item as Row, Line, Menu, NumberField, Pop, Segments, Sub } from "alto-ui/kit";
import { useLayoutEffect, useRef, useState } from "react";
import { COLORS, SHAPES, SIZES, type Fill, type Item, type Kind } from "../shared/board";
import type { Actions, View } from "./board";
import type { Box } from "../shared/geometry";
import { FILL_ROWS, FontField, HeadField, Named, RouteField, SHAPE_ICONS, SHAPE_NAMES, Swatches, WidthField, colorName, paint } from "./pickers";

const WORDY: Kind[] = ["shape", "note", "text"];
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** `box`: what is picked, on the board. `onEdit`: writes in the one item picked, when it takes words. */
export function StyleBar({ picked, box, view, narrow, actions, onEdit }: { picked: readonly Item[]; box: Box; view: View; narrow: boolean; actions: Actions; onEdit?: () => void }) {
  const node = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const now = node.current!.offsetWidth;
    if (now !== width) setWidth(now);
  });
  const of = (kinds: Kind[]) => picked.filter((i) => kinds.includes(i.kind));
  /** What the picked items of `kinds` all have for `key`: undefined when they differ. */
  const shared = <T,>(kinds: Kind[], key: string): T | undefined => {
    const values = new Set(of(kinds).map((i) => (i as unknown as Record<string, unknown>)[key]));
    return values.size === 1 ? ([...values][0] as T) : undefined;
  };
  const has = (...kinds: Kind[]) => of(kinds).length > 0;
  const locked = picked.every((i) => i.lock);
  const grouped = picked.some((i) => i.group);

  // Above what is picked; under it, clear of its turning handle, when the bar is in the way; else under the bar.
  const top = box.y * view.k + view.y;
  const above = top - 48;
  const under = top + box.h * view.k + 44;
  const place = narrow ? undefined : { left: clamp((box.x + box.w / 2) * view.k + view.x - width / 2, 8, Math.max(8, window.innerWidth - width - 8)), top: above >= 48 ? Math.min(above, window.innerHeight - 104) : under <= window.innerHeight - 104 ? under : 48 };

  const stroked: Kind[] = ["shape", "line", "pen"];
  const strokeKey = (i: Item) => (i.kind === "shape" ? "stroke" : "color");
  const strokes = new Set(of(stroked).map((i) => (i as unknown as Record<string, string>)[strokeKey(i)]));
  const stroke = strokes.size === 1 ? [...strokes][0] : undefined;
  return (
    <div ref={node} className={narrow ? "pill cv-style is-narrow" : "pill cv-style"} style={place} role="toolbar" aria-label="Selection">
      {locked ? (
        <IconButton icon={SquareUnlock02Icon} label="Unlock" onClick={() => actions.lock(false)} />
      ) : (
        <>
          {has("shape") && (
            <Menu label="Shape" width={220} trigger={<IconButton icon={ShapesIcon} label="Shape" />}>
              {SHAPES.map((s) => (
                <Row key={s} icon={SHAPE_ICONS[s]} checked={shared(["shape"], "shape") === s} onSelect={() => actions.set({ shape: s }, ["shape"])}>
                  {SHAPE_NAMES[s]}
                </Row>
              ))}
            </Menu>
          )}
          {has("shape", "note") && (
            <Pop label="Fill" tip="Fill" trigger={<button type="button" className="ib cv-dot" aria-label={`Fill: ${colorName(shared<string>(["shape", "note"], "fill") ?? "mixed")}`}><span data-none={shared(["shape", "note"], "fill") === "none" || undefined} style={{ background: paint(shared<string>(["shape", "note"], "fill") ?? "none") }} /></button>}>
              <div className="cv-pop">
                <Swatches label="Fill" value={shared<Fill>(["shape", "note"], "fill")} options={FILL_ROWS} onChange={(fill) => actions.set({ fill }, ["shape", "note"])} />
              </div>
            </Pop>
          )}
          {has(...stroked) && (
            <Pop label="Line" tip={has("shape") ? "Outline" : "Line"} trigger={<button type="button" className="ib cv-dot is-ring" aria-label={`Line: ${colorName(stroke ?? "mixed")}`}><span data-none={stroke === "none" || undefined} style={{ color: paint(stroke ?? "none") }} /></button>}>
              <div className="cv-pop">
                <Swatches
                  label="Line color"
                  value={stroke}
                  options={has("line", "pen") ? COLORS : ["none", ...COLORS]}
                  onChange={(color) => {
                    if (has("shape")) actions.set({ stroke: color }, ["shape"]);
                    if (has("line", "pen")) actions.set({ color }, ["line", "pen"]);
                  }}
                />
                <Named name="Width">
                  <WidthField value={shared(stroked, "sw")} wide={of(stroked).every((i) => i.kind === "pen" && i.hl)} onChange={(sw) => actions.set({ sw }, stroked)} />
                </Named>
                {has("shape", "line") && (
                  <Segments
                    label="Dashes"
                    value={shared<"solid" | "dash" | "dot">(["shape", "line"], "dash")}
                    options={[
                      { value: "solid", label: "Solid", icon: SolidLine01Icon },
                      { value: "dash", label: "Dashed", icon: DashedLine01Icon },
                      { value: "dot", label: "Dotted", icon: DashedLine02Icon },
                    ]}
                    onChange={(dash) => actions.set({ dash }, ["shape", "line"])}
                  />
                )}
              </div>
            </Pop>
          )}
          {has("line") && (
            <Pop label="Path and ends" trigger={<IconButton icon={Route01Icon} label="Path and ends" />}>
              <div className="cv-pop">
                <Named name="Path">
                  <RouteField value={shared(["line"], "route")} onChange={(route) => actions.set({ route }, ["line"])} />
                </Named>
                <div className="panel-two">
                  <Named name="Start">
                    <HeadField label="Start" value={shared(["line"], "start")} onChange={(start) => actions.set({ start }, ["line"])} />
                  </Named>
                  <Named name="End">
                    <HeadField label="End" value={shared(["line"], "end")} onChange={(end) => actions.set({ end }, ["line"])} />
                  </Named>
                </div>
              </div>
            </Pop>
          )}
          {has(...WORDY) && (
            <Pop label="Text style" trigger={<IconButton icon={TextFontIcon} label="Text style" />}>
              <div className="cv-pop">
                <div className="panel-two">
                  <NumberField label="Size" value={shared(WORDY, "size")} min={6} max={400} options={SIZES.map((n) => ({ value: n, label: String(n) }))} onChange={(size) => actions.set({ size }, WORDY)} />
                  <FontField value={shared(WORDY, "font")} onChange={(font) => actions.set({ font }, WORDY)} />
                </div>
                <div className="cv-row">
                  <div className="pill cv-flat">
                    <IconButton icon={TextBoldIcon} label="Bold" on={shared(WORDY, "bold") === true} onClick={() => actions.set({ bold: shared(WORDY, "bold") !== true }, WORDY)} />
                    <IconButton icon={TextItalicIcon} label="Italic" on={shared(WORDY, "italic") === true} onClick={() => actions.set({ italic: shared(WORDY, "italic") !== true }, WORDY)} />
                  </div>
                  <Segments
                    label="Align"
                    value={shared<"left" | "center" | "right">(WORDY, "align")}
                    options={[
                      { value: "left", label: "Left", icon: TextAlignLeftIcon },
                      { value: "center", label: "Center", icon: TextAlignCenterIcon },
                      { value: "right", label: "Right", icon: TextAlignRightIcon },
                    ]}
                    onChange={(align) => actions.set({ align }, WORDY)}
                  />
                </div>
                <Swatches label="Text color" value={shared<"auto" | (typeof COLORS)[number]>(WORDY, "color")} options={["auto", ...COLORS]} onChange={(color) => actions.set({ color }, WORDY)} />
              </div>
            </Pop>
          )}
          {onEdit && <IconButton icon={PencilEdit02Icon} label="Edit text" shortcut="enter" onClick={onEdit} />}
          <span className="pill-line" />
          <IconButton icon={Copy01Icon} label="Duplicate" shortcut="mod+d" onClick={actions.duplicate} />
          <IconButton icon={Delete02Icon} label="Remove" shortcut="delete" onClick={actions.remove} />
          <Menu label="Arrange" align="end" width={232} trigger={<IconButton icon={MoreHorizontalIcon} label="Arrange" />}>
            <Row icon={LayerBringToFrontIcon} shortcut="shift+]" onSelect={() => actions.order("front")}>
              Bring to front
            </Row>
            <Row icon={LayerBringForwardIcon} shortcut="]" onSelect={() => actions.order("forward")}>
              Bring forward
            </Row>
            <Row icon={LayerSendBackwardIcon} shortcut="[" onSelect={() => actions.order("backward")}>
              Send backward
            </Row>
            <Row icon={LayerSendToBackIcon} shortcut="shift+[" onSelect={() => actions.order("back")}>
              Send to back
            </Row>
            {picked.length > 1 && (
              <>
                <Line />
                <Sub icon={AlignLeftIcon} label="Align" width={200}>
                  <Row icon={AlignLeftIcon} onSelect={() => actions.align("left")}>
                    Left
                  </Row>
                  <Row icon={AlignHorizontalCenterIcon} onSelect={() => actions.align("center")}>
                    Center
                  </Row>
                  <Row icon={AlignRightIcon} onSelect={() => actions.align("right")}>
                    Right
                  </Row>
                  <Line />
                  <Row icon={AlignTopIcon} onSelect={() => actions.align("top")}>
                    Top
                  </Row>
                  <Row icon={AlignVerticalCenterIcon} onSelect={() => actions.align("middle")}>
                    Middle
                  </Row>
                  <Row icon={AlignBottomIcon} onSelect={() => actions.align("bottom")}>
                    Bottom
                  </Row>
                </Sub>
                <Row icon={DistributeHorizontalCenterIcon} disabled={picked.length < 3} onSelect={() => actions.distribute("across")}>
                  Space out across
                </Row>
                <Row icon={DistributeVerticalCenterIcon} disabled={picked.length < 3} onSelect={() => actions.distribute("down")}>
                  Space out down
                </Row>
              </>
            )}
            <Line />
            {picked.length > 1 && (
              <Row icon={GroupItemsIcon} shortcut="mod+g" onSelect={() => actions.group(true)}>
                Group
              </Row>
            )}
            {grouped && (
              <Row icon={UngroupItemsIcon} shortcut="mod+shift+g" onSelect={() => actions.group(false)}>
                Ungroup
              </Row>
            )}
            <Row icon={SquareLock02Icon} onSelect={() => actions.lock(true)}>
              Lock
            </Row>
          </Menu>
        </>
      )}
    </div>
  );
}
