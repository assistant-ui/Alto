// Download: the picture as it shows, as a file of the kind and size somebody wants, or on their clipboard.
import { Copy01Icon, Download04Icon } from "@hugeicons/core-free-icons";
import { Icon, IconButton, Pop, Segments, Switch } from "alto-ui/kit";
import { keep, kept } from "alto-ui/kept";
import { useState } from "react";
import { MAX_PIXELS, MAX_SIDE, type Size } from "../shared/picture";
import type { Kind } from "./render";

export type Wish = { kind: Kind; by: 0.5 | 1 | 2; marks: boolean };
const USUAL: Wish = { kind: "png", by: 1, marks: true };
/** A canvas makes a PNG where the browser can't write WebP, as in Safari. */
const WEBP = document.createElement("canvas").toDataURL("image/webp").startsWith("data:image/webp");
const canCopy = () => typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function";

/** `marks`: something is drawn on it, which can be left out. `clear`: some of it is see-through. */
export function Save({ size, marks, clear, onSave, onCopy }: { size: Size; marks: boolean; clear: boolean; onSave: (wish: Wish) => void; onCopy: (wish: Wish) => void }) {
  const [wish, setWish] = useState<Wish>(() => ({ ...USUAL, ...kept<Wish>("save") }));
  const set = (change: Partial<Wish>) => {
    const next = { ...wish, ...change };
    setWish(next);
    keep("save", next);
  };
  const fits = (by: number) => size.w * by * size.h * by <= MAX_PIXELS && Math.max(size.w, size.h) * by <= MAX_SIDE;
  const by = fits(wish.by) ? wish.by : 1;
  const kind = wish.kind === "webp" && !WEBP ? "png" : wish.kind;
  return (
    <Pop label="Download" tip="Download" align="end" trigger={<button type="button" className="pill is-round" aria-label="Download"><Icon name={Download04Icon} size={16} /></button>}>
      {(close) => (
        <div className="save">
          <Segments label="Kind" value={kind} options={[{ value: "png", label: "PNG" }, { value: "jpeg", label: "JPEG" }, ...(WEBP ? [{ value: "webp" as const, label: "WebP" }] : [])]} onChange={(kind) => set({ kind })} />
          <Segments label="Size" value={String(by)} options={["0.5", "1", "2"].filter((one) => fits(Number(one))).map((one) => ({ value: one, label: `${one === "0.5" ? "½" : one}×` }))} onChange={(one) => set({ by: Number(one) as Wish["by"] })} />
          <p>
            {Math.max(1, Math.round(size.w * by))} × {Math.max(1, Math.round(size.h * by))}
            {clear && kind === "jpeg" && ", with white where it is see-through"}
          </p>
          {marks && (
            <label className="panel-switch">
              With markup
              <Switch label="With markup" on={wish.marks} onChange={(on) => set({ marks: on })} />
            </label>
          )}
          <div className="save-do">
            <button type="button" className="solid-btn" onClick={() => (close(), onSave({ ...wish, kind, by }))}>
              Download
            </button>
            {canCopy() && <IconButton icon={Copy01Icon} label="Copy the picture" onClick={() => (close(), onCopy({ ...wish, by }))} />}
          </div>
        </div>
      )}
    </Pop>
  );
}
