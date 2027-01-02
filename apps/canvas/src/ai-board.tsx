// The AI's board: the prompt dialog, the model stream (generateBoard), and putting each item on the board as the agent's
// cursor gets to it (Drawer), all as one step of undo.
import { commitFirst, composing } from "alto-ui/keys";
import { errorText } from "alto-ui/error-text";
import { Dialog, Notice, type Toast } from "alto-ui/kit";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { itemMark, type Item } from "../shared/board";
import { boundsOf, touches, union, type Box, type ById, type Pt } from "../shared/geometry";
import type { BoardHistory, Step } from "./history";
import type { View } from "./viewport";
import { drawn, Drawer, madeIds, NOTHING, still, type Drawing } from "./draw";
import { Broken, generateBoard } from "./generate";
import { sawIn } from "./ops";
import { useEvent } from "./use-event";

const DEMO_PROMPTS = [
  { label: "System architecture", prompt: "A clean system architecture diagram for a collaborative web app with browser clients, edge workers, WebSockets, and SQLite storage" },
  { label: "Sprint retro", prompt: "A sprint retrospective board with sticky notes grouped into What went well, What to improve, and Next actions" },
  { label: "User flow", prompt: "A product onboarding user flow diagram from landing page to first project created, with decision diamonds and arrows" },
  { label: "Launch roadmap", prompt: "A 3-phase product launch roadmap with milestones, owners, and key risks on sticky notes" },
] as const;

type Making = { abort: AbortController; written: Item[]; step?: Step; drained?: () => void };

export function useAiBoard({
  items,
  real,
  canEdit,
  history,
  moves,
  setSel,
  setToasts,
  flash,
  top,
  full,
  rect,
  toBoard,
  viewOf,
  glide,
}: {
  items: readonly Item[];
  real: ById;
  canEdit: boolean;
  history: BoardHistory;
  moves: RefObject<number>;
  setSel: (ids: string[]) => void;
  setToasts: (toasts: Toast[]) => void;
  flash: (text: string) => void;
  top: () => number;
  full: (adding?: number) => boolean;
  rect: () => DOMRect;
  toBoard: (clientX: number, clientY: number) => Pt;
  viewOf: (boxes: Box[], closest: number, room?: { x: number; top: number; bottom: number }) => View;
  glide: (to: View) => void;
}) {
  /** What the AI's agent is drawing, over the board's state. */
  const [drawer] = useState(() => new Drawer(items));
  const [drawing, setDrawing] = useState<Drawing>(NOTHING);
  const [genOpen, setGenOpen] = useState(false);
  const [genPrompt, setGenPrompt] = useState("");
  const [genError, setGenError] = useState<string>();

  const making = useRef<Making>(undefined);
  const [isMaking, setIsMaking] = useState(false);
  const frame = useRef(0);
  const late = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Draws the next frame, and goes on for as long as there is something to draw. `unseen`: no frame came for it. */
  const tick = useEvent((unseen?: boolean) => {
    cancelAnimationFrame(frame.current);
    setDrawing(drawer.frame(performance.now(), real, unseen));
    if (making.current && !drawer.making) making.current.drained?.();
    if (!drawer.busy) return;
    frame.current = requestAnimationFrame(() => {
      clearTimeout(late.current);
      late.current = undefined;
      tick();
    });
    // Safari gives an app behind another Alto tab next to no frames, and doesn't tell its page that it is hidden.
    late.current ??= setTimeout(() => {
      late.current = undefined;
      tick(true);
    }, 1000);
  });
  useLayoutEffect(() => {
    drawer.see(items);
    if (drawer.busy) tick();
  }, [items]);
  useEffect(() => {
    // A page nobody sees draws no frames: what waits goes on the board as it is.
    const hidden = () => drawer.busy && tick();
    document.addEventListener("visibilitychange", hidden);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      cancelAnimationFrame(frame.current);
      clearTimeout(late.current);
      making.current?.abort.abort();
    };
  }, []);
  /** The board is drawn, or never will be. */
  const madeOrNot = useCallback(() => {
    making.current = undefined;
    setIsMaking(false);
  }, []);
  /** Stops the model and its cursor. What is drawn stays, whole, and one undo takes it back. */
  const stopMaking = useCallback(() => {
    making.current?.abort.abort();
    drawer.stop();
    setDrawing(NOTHING);
    madeOrNot();
  }, [drawer, madeOrNot]);
  /** Puts the next item the model wrote on the board. */
  const putNext = useEvent((): Item | undefined => {
    const now = making.current;
    const item = now?.written.shift();
    if (!now || !item) return undefined;
    if (!now.step) {
      now.step = { undo: { remove: [] }, redo: { add: [] } };
      history.push(now.step);
    }
    now.step.undo.remove!.push(item.id);
    Object.assign((now.step.undo.saw ??= {}), sawIn([item]));
    (now.step.undo.marks ??= {})[item.id] = itemMark(item);
    now.step.redo.add!.push(item);
    history.touch(item.id);
    history.add([item]).catch((e: unknown) => {
      if (making.current === now) stopMaking();
      flash(errorText(e));
    });
    return item;
  });
  /** Where a new board of a size goes: the middle of what the person sees, or beside everything when something is there. */
  const roomFor = useEvent((size: { w: number; h: number }): Pt => {
    const r = rect();
    const c = toBoard(r.left + r.width / 2, r.top + r.height / 2);
    const box = { x: Math.round(c.x - size.w / 2), y: Math.round(c.y - size.h / 2), ...size };
    const there = items.map((item) => boundsOf(item, real));
    if (!there.some((b) => touches(b, { x: box.x - 40, y: box.y - 40, w: box.w + 80, h: box.h + 80 }))) return box;
    const all = union(there);
    return { x: Math.round(all.x + all.w + 120), y: Math.round(all.y) };
  });
  // Clear of the toast over it, which ends 97px down, and, but on a phone, of the agent's name beside its cursor.
  const showArea = useEvent((area: Box) => glide(viewOf([area], 1.25, { x: Math.min(200, rect().width * 0.16), top: 124, bottom: 76 })));

  const runGenerate = useEvent(async () => {
    const asked = genPrompt.trim();
    if (!canEdit || making.current || !asked || full()) return;
    const now: Making = { abort: new AbortController(), written: [] };
    making.current = now;
    setIsMaking(true);
    setGenOpen(false);
    setSel([]);
    setToasts([]);
    const { signal } = now.abort;
    const seen = moves.current;
    const r = rect();
    drawer.start(toBoard(r.left + r.width / 2, r.top + r.height / 2), () => now.written, putNext);
    tick();
    let problem: unknown;
    try {
      await generateBoard(asked, {
        at: roomFor,
        idOf: madeIds(),
        z: top(),
        signal,
        onArea: (area) => moves.current === seen && showArea(area),
        onItem: (item) => {
          now.written.push(item);
          if (still()) tick();
        },
      });
    } catch (e) {
      problem = e;
    }
    if (making.current !== now) return;
    // What the model wrote is drawn to its end, also when it broke off.
    const drained = new Promise<void>((done) => (now.drained = done));
    drawer.finish();
    tick();
    await drained;
    if (making.current !== now) return;
    madeOrNot();
    if (!problem) return setGenPrompt("");
    if (now.step) return flash(`${problem instanceof Broken ? problem.message : `The assistant stopped: ${errorText(problem)}`} What it drew is on the board; Undo takes it off.`);
    setGenError(errorText(problem));
    setGenOpen(true);
  });

  /** The board's items as far as the agent has drawn them: items not yet reached are left out. */
  const visible = useCallback(
    (all: readonly Item[]) =>
      all.some((item) => drawing.parts.has(item.id) || drawer.unseen(item.id))
        ? all.flatMap((item) => {
            const part = drawing.parts.get(item.id);
            return part ? (drawn(item, part) ?? []) : drawer.unseen(item.id) ? [] : [item];
          })
        : all,
    [drawing, drawer],
  );

  return {
    drawing,
    visible,
    isMaking,
    genOpen,
    setGenOpen,
    genPrompt,
    genError,
    openGenerate: () => {
      setGenError(undefined);
      setGenOpen(true);
    },
    setPrompt: (value: string) => {
      setGenPrompt(value);
      setGenError(undefined);
    },
    stopMaking,
    stopIfMaking: (step: Step) => {
      if (step === making.current?.step) stopMaking();
    },
    runGenerate,
  };
}

export function GenerateDialog({
  open,
  onOpenChange,
  prompt,
  onPromptChange,
  error,
  onGenerate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  prompt: string;
  onPromptChange: (value: string) => void;
  error?: string;
  onGenerate: () => void;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Generate a board"
      about="Describe what you want on the board. Shapes, notes, and arrows will be added using your AI budget."
      width={440}
      foot={
        <>
          <button type="button" className="muted-btn" onClick={() => onOpenChange(false)}>
            Cancel
          </button>
          <button type="button" className="solid-btn" disabled={!prompt.trim()} onClick={onGenerate}>
            Generate
          </button>
        </>
      }
    >
      <div className="cv-gen">
        <div className="field">
          <textarea
            rows={3}
            placeholder="Architecture diagram for a web app, or a sprint retro board"
            value={prompt}
            autoFocus
            onChange={(e) => onPromptChange(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !composing(e) && !commitFirst(e)) {
                e.preventDefault();
                onGenerate();
              }
            }}
          />
        </div>
        <div className="cv-gen-chips" role="group" aria-label="Example prompts">
          {DEMO_PROMPTS.map((ex) => (
            <button key={ex.label} type="button" className="cv-gen-chip" onClick={() => onPromptChange(ex.prompt)}>
              {ex.label}
            </button>
          ))}
        </div>
        {error && <Notice tone="problem" title={error} />}
      </div>
    </Dialog>
  );
}
