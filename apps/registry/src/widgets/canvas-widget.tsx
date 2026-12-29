// For the Canvas app (apps/canvas). `notes` are its stickies: where each is, from the corner shown, and its words.
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { Pointer, type Who } from "./flags";
import "./widget.css";
import "./canvas-widget.css";

export type Note = { id: string; text: string; x: number; y: number };
const NOTES: Note[] = [
  { id: "door", text: "Keep the blue door", x: 26, y: 24 },
  { id: "windows", text: "Bigger windows here", x: 232, y: 112 },
  { id: "boat", text: "Where does the boat go?", x: 40, y: 136 },
];
const WHO = {
  ana: { name: "Ana", color: "#0090ff" },
  iggy: { name: "Iggy", color: "#8e4ec6", critter: "orb" },
} satisfies Record<string, Who>;
type Name = keyof typeof WHO;
/** Where each pointer goes, which note goes with it, and how much of Iggy's own note is written. */
type Step = Record<Name, [x: number, y: number]> & { moves?: [note: string, x: number, y: number]; written?: string };
const STEPS: Step[] = [
  { ana: [96, 88], iggy: [196, 60] },
  { ana: [112, 96], iggy: [250, 156] },
  { ana: [112, 96], iggy: [204, 66], moves: ["windows", 144, 22] },
  { ana: [92, 184], iggy: [206, 140], written: "" },
  { ana: [92, 184], iggy: [240, 146], written: "By the" },
  { ana: [160, 170], iggy: [250, 160], written: "By the stairs!", moves: ["boat", 108, 122] },
  { ana: [206, 88], iggy: [250, 190], written: "By the stairs!" },
  { ana: [150, 60], iggy: [204, 66], written: "By the stairs!" },
  { ana: [96, 88], iggy: [250, 156], written: "By the stairs!", moves: ["windows", 232, 112] },
];
const WIDE = 352;

export default function CanvasWidget({ notes: given, onMove }: { notes?: Note[]; onMove?: (note: string, x: number, y: number) => void }) {
  // The two who move them are made up, so they are only on the made-up board.
  const made = !given;
  const notes = given ?? NOTES;
  const board = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(0);
  /** Notes you moved: the made-up two leave them there, and on a board of your own they are there until the app moves one. */
  const [mine, setMine] = useState<Record<string, [number, number]>>({});
  const held = useRef<{ id: string; x: number; y: number }>(null);
  const theirs = given && JSON.stringify(given.map(({ id, x, y }) => [id, x, y]));
  useEffect(() => {
    if (theirs) setMine((was) => Object.fromEntries(Object.entries(was).filter(([id]) => id === held.current?.id)));
  }, [theirs]);
  // A narrower board is the same one, smaller.
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const see = new ResizeObserver(([entry]) => setScale(Math.min(1, entry!.contentRect.width / WIDE)));
    see.observe(board.current!);
    return () => see.disconnect();
  }, []);
  useEffect(() => {
    if (!made) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return setStep(6);
    const timer = setInterval(() => setStep((was) => (was + 1) % STEPS.length), 1500);
    return () => clearInterval(timer);
  }, [made]);

  const now = STEPS[step]!;
  const places = new Map<string, [number, number]>(notes.map((note) => [note.id, [note.x, note.y]]));
  for (const { moves } of made ? STEPS.slice(0, step + 1) : []) if (moves && places.has(moves[0])) places.set(moves[0], [moves[1], moves[2]]);
  for (const [id, place] of Object.entries(mine)) places.set(id, place);

  const take = (e: PointerEvent<HTMLElement>, id: string) => {
    const [x, y] = places.get(id)!;
    e.currentTarget.setPointerCapture(e.pointerId);
    held.current = { id, x: x - e.clientX / scale, y: y - e.clientY / scale };
  };
  const drag = (e: PointerEvent<HTMLElement>) => {
    const one = held.current;
    if (!one) return;
    const within = (at: number, most: number) => Math.min(most, Math.max(6, at));
    setMine({ ...mine, [one.id]: [within(one.x + e.clientX / scale, WIDE - 90), within(one.y + e.clientY / scale, 150)] });
  };
  const drop = () => {
    const one = held.current;
    held.current = null;
    if (one && mine[one.id]) onMove?.(one.id, ...mine[one.id]!);
  };
  const at = ([x, y]: [number, number]) => ({ "--x": `${x}px`, "--y": `${y}px` }) as CSSProperties;

  return (
    <div ref={board} className="widget is-card canvas-widget" style={{ "--scale": scale } as CSSProperties}>
      <div>
        {notes.map((note) => (
          <p key={note.id} data-mine={note.id in mine || undefined} style={at(places.get(note.id)!)} onPointerDown={(e) => take(e, note.id)} onPointerMove={drag} onPointerUp={drop} onPointerCancel={drop}>
            {note.text}
          </p>
        ))}
        {made && now.written !== undefined && (
          <p data-new style={at([196, 126])}>
            {now.written}
          </p>
        )}
        {made && (Object.keys(WHO) as Name[]).map((name) => (
          <Pointer key={name} who={WHO[name]} x={now[name][0]} y={now[name][1]} />
        ))}
      </div>
    </div>
  );
}
