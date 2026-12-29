// For the Pages app (apps/pages), and Docs (apps/docs). `todos` are a page's Blocks of the kind "todo", and the
// flags are the ones Pages shows.
import { Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Caret, type Who } from "./flags";
import { useGiven } from "./given";
import "./widget.css";
import "./pages-widget.css";

export type Todo = { id: string; text: string; checked?: boolean };
const TODOS: Todo[] = [
  { id: "1", text: "Book the ferry" },
  { id: "2", text: "Ask about the dog", checked: true },
  { id: "3", text: "Pack the good knife" },
];
/** The agent, who writes the line under the title, and the person, who is at the to-dos. */
export type Writers = { agent: Who; person: Who; lines: string[] };
const WRITERS: Writers = {
  agent: { name: "Iggy", color: "#8e4ec6", critter: "orb" },
  person: { name: "Ana", color: "#0090ff" },
  lines: ["The ferry leaves at 9:40. Be there by nine.", "It may rain on Saturday, so I moved the walk to Sunday.", "Ana's cousin has two bikes we can borrow."],
};
const wait = (ms: number, signal: AbortSignal) => new Promise<void>((go, no) => {
  const timer = setTimeout(go, ms);
  signal.addEventListener("abort", () => (clearTimeout(timer), no(new Error("Gone"))));
});

/** `onChange`: every to-do, each time you tick one, and that one. `todos` are always drawn as the app gives them. */
export default function PagesWidget({ title = "Weekend away", todos: given, onChange, writers = given || onChange ? undefined : WRITERS }: { title?: string; todos?: Todo[]; writers?: Writers; onChange?: (todos: Todo[], changed: Todo) => void }) {
  const [all, setAll] = useGiven(given, onChange, onChange ? [] : TODOS);
  const [line, setLine] = useState(writers?.lines[0] ?? "");
  const [marked, setMarked] = useState(false);
  const [there, setThere] = useState(0);
  const [moved, setMoved] = useState(0);
  const now = useRef(all);
  now.current = all;
  const tick = (id: string) => setAll((was) => was.map((one) => (one.id === id ? { ...one, checked: !one.checked } : one)));

  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || !writers?.lines.length) return;
    const gone = new AbortController();
    const { signal } = gone;
    const write = async (text: string) => {
      for (let i = 1; i <= text.length; i++) {
        setLine(text.slice(0, i));
        await wait(text[i - 1] === "." ? 260 : 28 + Math.random() * 46, signal);
      }
    };
    (async () => {
      setLine("");
      await wait(900, signal);
      for (let round = 0; ; round++) {
        await write(writers.lines[round % writers.lines.length]!);
        await wait(700, signal);
        // The person goes to the next to-do that is open, and ticks it.
        const open = now.current.findIndex((one) => !one.checked);
        const to = open < 0 ? round % (now.current.length || 1) : open;
        setThere(to);
        setMoved((was) => was + 1);
        await wait(1300, signal);
        const one = now.current[to];
        if (one) tick(one.id);
        await wait(3600, signal);
        // The agent selects what it wrote, then writes over it.
        setMarked(true);
        await wait(900, signal);
        setMarked(false);
        setLine("");
        await wait(200, signal);
      }
    })().catch(() => {});
    return () => gone.abort();
  }, [writers]);

  return (
    <div className="widget is-card pages-widget">
      <h2>{title}</h2>
      {writers && (
        <p>
          <span className={marked ? "who-selection" : undefined} style={{ "--who": writers.agent.color } as CSSProperties}>
            {line}
          </span>
          <Caret who={writers.agent} at={`${line.length} ${marked}`} />
        </p>
      )}
      <ul>
        {all.map((one, i) => (
          <li key={one.id}>
            <button
              type="button"
              role="checkbox"
              aria-checked={!!one.checked}
              onClick={() => {
                const changed = { ...one, checked: !one.checked };
                tick(one.id);
                onChange?.(all.map((was) => (was === one ? changed : was)), changed);
              }}
            >
              <i>
                <HugeiconsIcon icon={Tick02Icon} size={13} />
              </i>
              <span>
                {one.text}
                {writers && i === there && <Caret who={writers.person} at={`${moved} ${one.checked}`} />}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
