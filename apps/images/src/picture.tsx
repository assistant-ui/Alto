// The picture on the page: its original as it comes, painted as what is done to it changes, and drawn on a
// canvas as sharp as it is seen.
import type { LiveWorker } from "@alto-os/sdk";
import { errorText } from "alto-ui/error-text";
import { Reader } from "alto-ui/original-parts";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { Picture as Given } from "../backend/src/host";
import { isPlainColor, type Cut, type Look, type Size, type Stroke } from "../shared/picture";
import { compose, Painter, type Painted } from "./render";
import { useSettled } from "./stage";

/** `strokes`: the ones in it. A newer one is on its way until it is among them. */
export type Shown = { painted: Painted; strokes: readonly Stroke[]; full: Size };

/**
 * The original with its strokes, and without its background where that is taken away. `mine`: the file this page put here
 * itself, which needn't come back. `why` it didn't open, and `reopen` reads it again. `working` until what is asked for is what is shown, and `slow` once that takes a moment.
 * `whole` waits for that: what leaves the page is never from before the last step.
 */
export function usePainted(worker: LiveWorker, picture: Given | null | undefined, mine: RefObject<{ id: string; file: File } | undefined>, strokes: readonly Stroke[], cut: Cut | null, onProblem: (e: unknown) => void) {
  const [painter, setPainter] = useState<{ id: string; with: Painter }>();
  const [why, setWhy] = useState<string>();
  const [share, setShare] = useState(0);
  const [tries, setTries] = useState(0);
  const [shown, setShown] = useState<Shown & { id: string }>();
  const [working, setWorking] = useState(false);
  const [slow, setSlow] = useState(false);
  const problem = useRef(onProblem);
  problem.current = onProblem;
  /** The last that was asked for, until it is shown, and what is shown then. */
  const last = useRef<Promise<void>>(undefined);
  const is = useRef(shown);
  const show = (next: Shown & { id: string }) => setShown((is.current = next));

  const id = picture?.id;
  useEffect(() => {
    if (!picture) return;
    let gone = false;
    setWhy(undefined);
    setShare(0);
    void (async () => {
      const blob = mine.current?.id === picture.id ? mine.current.file : await new Reader(worker, picture).whole((n) => !gone && setShare(n));
      const original = await createImageBitmap(blob);
      if (!gone) setPainter({ id: picture.id, with: new Painter(original, { w: picture.w, h: picture.h }) });
    })().catch((e) => !gone && setWhy(errorText(e)));
    return () => void (gone = true);
  }, [id, worker, tries]);

  const asked = `${strokes.map((one) => one.id).join()}|${JSON.stringify(cut)}`;
  useEffect(() => {
    // Until another picture is here, what was done to it isn't painted on the one before.
    if (!painter || painter.id !== id) return;
    let gone = false;
    setWorking(true);
    const late = setTimeout(() => setSlow(true), 300);
    const { with: made } = painter;
    last.current = made
      .paint(strokes, cut)
      .then((painted) => void (!gone && painted && show({ id, painted, strokes, full: made.full })))
      .catch((e) => {
        if (gone) return;
        problem.current(e);
        // What there is stays in sight, and with nothing yet that is the original.
        show(is.current?.id === id ? { ...is.current, strokes } : { id, painted: { picture: made.original, key: "original" }, strokes, full: made.full });
      })
      .finally(() => {
        clearTimeout(late);
        if (!gone) (setWorking(false), setSlow(false));
      });
    return () => {
      gone = true;
      made.stop();
      clearTimeout(late);
    };
  }, [painter, id, asked]);

  const whole = async (): Promise<Shown> => {
    for (let asked; asked !== last.current; ) await (asked = last.current);
    if (!is.current || is.current.id !== id) throw new Error("Another picture is shown here now.");
    return is.current;
  };
  return { shown: shown?.id === id ? shown : undefined, whole, working, slow, why, share, reopen: () => setTries((n) => n + 1) };
}

/** The most pixels drawn for the screen, and while a slider is dragged. */
const SCREEN = 9_000_000;
const MOVING = 900_000;

/** `scale`: how large it is on the page. */
export function Picture({ shown: { painted, full }, look, size, scale, label }: { shown: Shown; look: Look; size: Size; scale: number; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const near = useSettled(scale, 140) * Math.min(3, devicePixelRatio);
  // In steps, so that it isn't drawn again for every bit of a zoom.
  const sharp = Math.min(1, 2 ** (Math.ceil(Math.log2(near) * 2) / 2), Math.sqrt(SCREEN / (size.w * size.h)));
  const color = JSON.stringify(look.color);
  const moving = useSettled(color, 160) !== color;
  const detail = moving && !isPlainColor(look.color) ? Math.min(sharp, Math.sqrt(MOVING / (size.w * size.h))) : sharp;
  const asked = JSON.stringify(look);
  useLayoutEffect(() => compose(canvas.current!, painted, look, full, detail), [painted, asked, full, detail]);
  return <canvas ref={canvas} className="picture" role="img" aria-label={label} data-near={scale > 5 || undefined} />;
}
