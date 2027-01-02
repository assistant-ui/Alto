// Crop: the kit's ImageCropper over the page, on all of the picture as it was painted, with turning and mirroring. The
// cropper counts in the pixels of what it is given, turned first and mirrored after; here a look is the other way round.
import { AspectRatioIcon } from "@hugeicons/core-free-icons";
import { Icon, ImageCropper, Item, Line, Menu } from "alto-ui/kit";
import { useEffect, useMemo, useState } from "react";
import { at, backTo, measure, PLAIN, placed, type Look, type Rect, type Size } from "../shared/picture";
import type { Shown } from "./picture";
import { fileOf } from "./render";

type Value = { x: number; y: number; width: number; height: number; rotation: 0 | 90 | 180 | 270; flipX: boolean; flipY: boolean };
type Turned = Pick<Look, "turn" | "flip">;

/** The longest side of what the cropper is given. */
const SIDE = 2000;
const RATIOS = [
  { label: "Free", ratio: undefined },
  { label: "Square", ratio: 1 },
  { label: "4 : 3", ratio: 4 / 3 },
  { label: "3 : 2", ratio: 3 / 2 },
  { label: "16 : 9", ratio: 16 / 9 },
  { label: "3 : 4", ratio: 3 / 4 },
  { label: "2 : 3", ratio: 2 / 3 },
  { label: "9 : 16", ratio: 9 / 16 },
];

const matrixOf = (turned: Turned, full: Size) => measure({ crop: null, ...turned, size: null }, full).matrix;
/** The crop as the cropper has it, and back. */
function valueOf({ crop, turn, flip }: Look, full: Size, by: number): Value {
  const { x, y, w, h } = crop ?? { x: 0, y: 0, ...full };
  const m = matrixOf({ turn, flip }, full);
  const [x1, y1] = at(m, x, y);
  const [x2, y2] = at(m, x + w, y + h);
  return { x: Math.min(x1, x2) * by, y: Math.min(y1, y2) * by, width: Math.abs(x2 - x1) * by, height: Math.abs(y2 - y1) * by, rotation: ((flip ? (4 - turn) % 4 : turn) * 90) as Value["rotation"], flipX: flip, flipY: false };
}
function lookOf({ x, y, width, height, rotation, flipX, flipY }: Value, full: Size, by: number): Turned & { crop: Rect | null } {
  const flip = flipX !== flipY;
  const quarters = Math.round(rotation / 90) + (flipY ? 2 : 0);
  const turn = ((((flip ? -quarters : quarters) % 4) + 4) % 4) as Look["turn"];
  const crop = backTo(matrixOf({ turn, flip }, full), { x: x / by, y: y / by, w: width / by, h: height / by });
  const all = crop.x < 0.75 && crop.y < 0.75 && crop.w > full.w - 1.5 && crop.h > full.h - 1.5;
  return { crop: all ? null : crop, turn, flip };
}

export function Crop({ shown, look, onDone, onCancel, onProblem }: { shown: Shown; look: Look; onDone: (change: Partial<Look>) => void; onCancel: () => void; onProblem: (e: unknown) => void }) {
  const { painted, full } = shown;
  const by = Math.min(1, SIDE / Math.max(full.w, full.h));
  const [src, setSrc] = useState<string>();
  // The box follows the file's crop until it is moved here, so that Done doesn't bring an old one back.
  const [own, setValue] = useState<Value>();
  const saved = useMemo(() => valueOf(look, full, by), [look.crop, look.turn, look.flip, full, by]);
  const value = own ?? saved;
  const [ratio, setRatio] = useState<(typeof RATIOS)[number]>(RATIOS[0]!);
  useEffect(() => {
    let url: string | undefined;
    let gone = false;
    fileOf(painted, { ...PLAIN, color: look.color, behind: look.behind }, full, [], { by, kind: "png" }).then(
      (blob) => !gone && setSrc((url = URL.createObjectURL(blob))),
      (e) => gone || (onProblem(e), onCancel()),
    );
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, []);
  const to = useMemo(() => lookOf(value, full, by), [value, full, by]);
  const size = measure({ ...look, ...placed(look, full, to) }, full).size;
  if (!src) return null;
  return (
    <div className="cropping" data-own>
      <ImageCropper label="The part to keep" src={src} alt="" value={value} ratio={ratio.ratio} onChange={(next) => setValue(next as Value)}>
        <span className="pill-line" />
        <Menu
          label="Shape"
          side="top"
          align="center"
          offset={12}
          trigger={
            <button type="button" className="tb">
              <Icon name={AspectRatioIcon} size={16} />
              {ratio.label}
            </button>
          }
        >
          {RATIOS.map((one, i) => (
            <div key={one.label} role="none">
              {i === 1 && <Line />}
              <Item checked={one === ratio} onSelect={() => setRatio(one)}>
                {one.label}
              </Item>
            </div>
          ))}
        </Menu>
        <span className="crop-size">
          {size.w} × {size.h}
        </span>
        <span className="dock-done">
          <button type="button" className="tb" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="solid-btn" onClick={() => (own ? onDone(placed(look, full, to)) : onCancel())}>
            Done
          </button>
        </span>
      </ImageCropper>
    </div>
  );
}
