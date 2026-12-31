// What the assistant changed on the page and the person hasn't seen to yet (editor.ts's Flagged), marked where it stands:
// a pale card around each run of blocks, a line where blocks were taken out, and under the last of it the pill to undo
// the last answer, ask for another change or accept all (alto-ui/flag). The words' own color is the blocks' (`is-flagged`, styles.css).
import { useRef, useState } from "react";
import { usePlaced } from "./placed";

type Box = { top: number; left: number; width: number; height: number };

/** `el`: a block's element. `runs`: blocks that follow each other. `gaps`: the block over each place something was taken out of, null at the page's top. */
export function FlagMarks({ root, el, runs, gaps }: { root: { current: HTMLElement | null }; el: (block: string) => HTMLElement | null | undefined; runs: string[][]; gaps: (string | null)[] }) {
  const layer = useRef<HTMLDivElement>(null);
  const [boxes, setBoxes] = useState<Box[]>([]);
  usePlaced(root, () => {
    const base = layer.current?.getBoundingClientRect();
    const page = root.current?.getBoundingClientRect();
    if (!base || !page) return;
    const box = (top: number, height: number): Box => ({ top: Math.round(top - base.top), left: Math.round(page.left - base.left), width: Math.round(page.width), height: Math.round(height) });
    const next = [
      ...runs.flatMap((ids) => {
        const all = ids.flatMap((id) => el(id)?.getBoundingClientRect() ?? []);
        const top = Math.min(...all.map((b) => b.top));
        return all.length ? box(top, Math.max(...all.map((b) => b.bottom)) - top) : [];
      }),
      ...gaps.flatMap((id) => {
        const line = id === null ? page.top : el(id)?.getBoundingClientRect().bottom;
        return line === undefined ? [] : box(line, 0);
      }),
    ];
    if (JSON.stringify(next) !== JSON.stringify(boxes)) setBoxes(next);
  });
  return (
    <div ref={layer} className="flag-marks" aria-hidden>
      {boxes.map((box, i) => (
        <div key={i} className={box.height ? undefined : "is-gap"} style={box} />
      ))}
    </div>
  );
}
