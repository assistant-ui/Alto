// For the Slides app (apps/slides). `deck` is its State's text: Markdown, a line of --- between two slides.
import { ArrowLeft01Icon, ArrowRight01Icon, PauseIcon, PlayIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useState, type CSSProperties } from "react";
import { Glass } from "alto-ui/kit";
import "./widget.css";
import "./slides-widget.css";

const SAMPLE = `# A house by the lighthouse

What we'd change, and what we'd keep

---

## Keep

- The blue door
- The kitchen table
- Every window

---

## Change

- The stairs
- The heating

---

# When do we start?`;
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
const plain = (line: string) => line.replace(/^(#+|[-*]|\d+\.)\s+/, "").replace(/[*_`]/g, "");

const Lines = ({ of = [] }: { of?: string[] }) =>
  of.map((line, i) => (
    <span key={i} data-as={/^#\s/.test(line) ? "title" : line.startsWith("#") ? "head" : /^[-*]\s/.test(line) ? "point" : undefined}>
      {plain(line)}
    </span>
  ));

/** `onGo`: the slide that is up now, from 0. */
export default function SlidesWidget({ deck = SAMPLE, onGo }: { deck?: string; onGo?: (slide: number) => void }) {
  const slides = deck.split(/\n\s*\n---[ \t]*(?:\n|$)/).map((slide) => slide.split("\n").filter((line) => line.trim()));
  const [at, setAt] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const [talking, setTalking] = useState(false);
  useEffect(() => {
    if (!talking) return;
    const timer = setInterval(() => setSeconds((was) => was + 1), 1000);
    return () => clearInterval(timer);
  }, [talking]);
  const next = slides[at + 1];
  const go = (to: number) => {
    if (to < 0 || to >= slides.length) return;
    setAt(to);
    onGo?.(to);
  };
  return (
    <div className="widget is-card slides-widget" style={{ "--part": (at + 1) / slides.length } as CSSProperties} onKeyDown={(e) => (e.key === "ArrowRight" ? go(at + 1) : e.key === "ArrowLeft" && go(at - 1))}>
      <button key={at} type="button" className="slides-widget-slide" aria-label={`Slide ${at + 1}. Press for the next`} onClick={() => go(at + 1)}>
        <Lines of={slides[at]} />
      </button>
      {next && (
        <button key={`next ${at}`} type="button" className="slides-widget-next" aria-label="The next slide" title="Next" onClick={() => go(at + 1)}>
          <span>
            <Lines of={next} />
          </span>
        </button>
      )}
      <Glass live>
        <button type="button" aria-label="Back" disabled={!at} onClick={() => go(at - 1)}>
          <HugeiconsIcon icon={ArrowLeft01Icon} size={18} />
        </button>
        <span>
          {at + 1} of {slides.length}
        </span>
        <button type="button" aria-label="Next" disabled={at === slides.length - 1} onClick={() => go(at + 1)}>
          <HugeiconsIcon icon={ArrowRight01Icon} size={18} />
        </button>
        <i />
        <button type="button" aria-label={talking ? "Pause the clock" : "Start the clock"} data-clock onClick={() => setTalking(!talking)}>
          <HugeiconsIcon icon={talking ? PauseIcon : PlayIcon} size={14} />
          {clock(seconds)}
        </button>
      </Glass>
    </div>
  );
}
