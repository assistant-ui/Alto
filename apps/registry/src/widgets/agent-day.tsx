// An agent and a person in the same file: it moves dinner when it is told to, and sees where the person moves it.
import { AgentDots } from "alto-ui/kit/agent-dots";
import { Bubbles } from "alto-ui/kit/bubbles";
import { Layers } from "alto-ui/kit/layers";
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { calm, useInView } from "./parts/playing";
import { ReplyChip } from "./parts/reply-chip";
import "./widget.css";
import "./agent-day.css";

// Hours after five.
const HOURS = 6;
const LATE = 1 + 2 / 3;
const LANDS = LATE + 1;
const LAST = HOURS - 1.25;
const clock = (at: number) => `${5 + Math.floor(at)}:${String(Math.round((at % 1) * 60)).padStart(2, "0")} PM`;

type Said = { id: string; mine?: boolean; text: string };
const HELLO: Said = { id: "0", text: "The ferry is an hour late, so I moved it. Shall I move dinner too?" };
const START = 2.5;

export default function AgentDay() {
  const root = useRef<HTMLElement>(null);
  const seen = useInView(root);
  const [dinner, setDinner] = useState(START);
  const [talk, setTalk] = useState<Said[]>([]);
  /** What it is about to say, and to do. */
  const [next, setNext] = useState<{ text: string; dinner?: number } | "hello" | undefined>("hello");
  const ferry = next === "hello" ? LATE - 1 : LATE;
  const [chips, setChips] = useState<string[]>([]);
  const [held, setHeld] = useState(false);
  const day = useRef<HTMLDivElement>(null);
  const from = useRef<{ y: number; at: number }>(undefined);

  useEffect(() => {
    if (!seen || !next) return;
    const then = setTimeout(() => {
      if (next === "hello") {
        setTalk([HELLO]);
        setChips(["Yes, please", "No, keep it"]);
      } else {
        if (next.dinner !== undefined) setDinner(next.dinner);
        setTalk((was) => [...was, { id: String(was.length), text: next.text }]);
      }
      setNext(undefined);
    }, calm() ? 0 : 1200);
    return () => clearTimeout(then);
  }, [seen, next]);

  const say = (text: string) => {
    if (text === "Start over") return setDinner(START), setTalk([]), setChips([]), setNext("hello");
    setTalk([...talk, { id: String(talk.length), mine: true, text }]);
    setChips(["Start over"]);
    if (text === "No, keep it") setNext({ text: `Okay, dinner stays at ${clock(dinner)}. You can drag it if you change your mind.` });
    else setNext({ text: "Done. Dinner is at 8:30 PM now.", dinner: 3.5 });
  };

  /** Dinner was put somewhere by hand. */
  const moved = (at: number) => {
    if (at === START && !talk.length) return;
    const soon = at < LANDS;
    setChips(soon ? ["Move it to 8:30", "Start over"] : ["Start over"]);
    setNext({ text: soon ? `I see dinner at ${clock(at)}, but the ferry only lands at ${clock(LANDS)}.` : `I see you moved dinner to ${clock(at)}. That works.` });
  };
  const snap = (at: number) => Math.min(LAST, Math.max(0, Math.round(at * 2) / 2));
  const drag = {
    onPointerDown: (e: PointerEvent) => {
      if (e.button) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      from.current = { y: e.clientY, at: dinner };
      setHeld(true);
    },
    onPointerMove: (e: PointerEvent) => {
      if (!from.current) return;
      const hour = day.current!.offsetHeight / HOURS;
      setDinner(snap(from.current.at + (e.clientY - from.current.y) / hour));
    },
    onPointerUp: () => {
      if (from.current && from.current.at !== dinner) moved(dinner);
      from.current = undefined;
      setHeld(false);
    },
    onPointerCancel: () => ((from.current = undefined), setHeld(false)),
    onKeyDown: (e: KeyboardEvent) => {
      const by = { ArrowDown: 0.5, ArrowUp: -0.5 }[e.key];
      if (!by) return;
      e.preventDefault();
      const at = snap(dinner + by);
      setDinner(at);
      if (at !== dinner) moved(at);
    },
  };

  /** At the same time as the ferry: beside it. */
  const clash = (dinner < ferry + 1 && dinner + 1.25 > ferry) || undefined;
  return (
    <section ref={root} className="widget agent-day" aria-label="Your agent works here too">
      <Layers
        front={
          <div className="agent-day-talk">
            <header>
              <AgentDots size={40} speaking={!!next} label="Your agent" />
              Your agent
            </header>
            <Bubbles label="A talk with your agent" color="#2f6fed" messages={talk.slice(-3)} typing={!!next} />
            <footer>
              {!next && chips.map((chip) => (
                <ReplyChip key={chip} onClick={() => say(chip)}>{chip}</ReplyChip>
              ))}
            </footer>
          </div>
        }
      >
        <div className="agent-day-evening">
          <h3>Friday</h3>
          <div ref={day}>
            {Array.from({ length: HOURS }, (_, h) => (
              <small key={h}>{5 + h} PM</small>
            ))}
            <p style={{ "--color": "#2f6fed", "--from": ferry, "--long": 1 } as CSSProperties} data-clash={clash}>
              Ferry
              <span>Leaves {clock(ferry)}</span>
            </p>
            <p
              role="slider"
              tabIndex={0}
              aria-label="Dinner"
              aria-orientation="vertical"
              aria-valuemin={0}
              aria-valuemax={LAST}
              aria-valuenow={dinner}
              aria-valuetext={clash ? `${clock(dinner)}, at the same time as the ferry` : clock(dinner)}
              style={{ "--color": "#cf5a1c", "--from": dinner, "--long": 1.25 } as CSSProperties}
              data-held={held || undefined}
              data-clash={clash}
              {...drag}
            >
              Dinner at the harbor
              <span>Table for three, {clock(dinner)}</span>
            </p>
          </div>
        </div>
      </Layers>
    </section>
  );
}
