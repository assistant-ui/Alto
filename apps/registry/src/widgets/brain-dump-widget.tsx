// For the Brain Dump app (apps/braindump). It makes three of its kinds of Output: stickies, bullets and writeup.
import { ArrowTurnBackwardIcon, LeftToRightListBulletIcon, StickyNote01Icon, TextAlignLeftIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { useEffect, useState, type CSSProperties } from "react";
import { useGiven } from "./given";
import "./widget.css";
import "./brain-dump-widget.css";

export type Kind = "stickies" | "bullets" | "writeup";
const KINDS: { kind: Kind; label: string; icon: IconSvgElement }[] = [
  { kind: "stickies", label: "Stickies", icon: StickyNote01Icon },
  { kind: "bullets", label: "Bullets", icon: LeftToRightListBulletIcon },
  { kind: "writeup", label: "Write-up", icon: TextAlignLeftIcon },
];
/** What comes to mind, while there is nothing there yet. */
const COMES = ["Call the dentist", "That boat idea", "A gift for Mia", "Why is the sink slow?"];
/** How each lies on the pile. */
const LEANS = [-4, 5, -1, 8, 2];
const thoughts = (text: string) =>
  text
    .split(/\n+|(?<=[.!?])\s+|;\s*/)
    .map((one) => one.trim().replace(/^[-*•]\s*/, ""))
    .filter(Boolean)
    .map((one) => one[0]!.toUpperCase() + one.slice(1));

/** One thought after another lands on the pile. Press one to start from it. */
function Comes({ onPick }: { onPick: (thought: string) => void }) {
  const [last, setLast] = useState(0);
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (held || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = setInterval(() => setLast((was) => was + 1), 3200);
    return () => clearInterval(timer);
  }, [held]);
  return (
    <div className="brain-dump-widget-comes" onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)}>
      {[3, 2, 1, 0].map((under) => {
        const at = last - under;
        const thought = COMES[at % COMES.length];
        return (
          thought && (
            <button key={at} type="button" inert={under > 0} data-under={under} style={{ "--lean": `${LEANS[at % LEANS.length]}deg` } as CSSProperties} onClick={() => onPick(thought)}>
              {thought}
            </button>
          )
        );
      })}
    </div>
  );
}

/** It keeps nothing. `onChange` gets the words each time they change, and `text` is always drawn as the app gives it. `onFormat`: takes the words and the kind, and gives back its items. Without it they are the words' own lines and sentences. */
export default function BrainDumpWidget({ text: given, onChange, onFormat }: { text?: string; onChange?: (text: string) => void; onFormat?: (text: string, kind: Kind) => Promise<string[]> }) {
  const [text, setText] = useGiven(given, onChange, "");
  const write = (to: string) => (setText(() => to), onChange?.(to));
  const [last, setMade] = useState<{ of: string; kind: Kind; items: string[] }>();
  // Of these words, not of others that were here.
  const made = last?.of === text ? last : undefined;
  const [busy, setBusy] = useState(false);
  const make = async (kind: Kind) => {
    setBusy(true);
    try {
      const items = onFormat ? await onFormat(text, kind) : thoughts(text);
      setMade({ of: text, kind, items: kind === "writeup" ? items.map((one) => (/[.!?]$/.test(one) ? one : `${one}.`)) : items });
    } catch {
      setMade(undefined);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="widget is-card brain-dump-widget" aria-busy={busy}>
      {made ? (
        <div key={made.kind} className="brain-dump-widget-made" data-kind={made.kind}>
          {made.kind === "writeup" ? (
            <p>{made.items.join(" ")}</p>
          ) : (
            <ul>
              {made.items.map((item, i) => (
                <li key={`${i} ${item}`} style={{ "--i": i } as CSSProperties}>
                  {item}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <>
          <textarea aria-label="Everything on your mind" placeholder="What's on your mind?" value={text} onChange={(e) => write(e.target.value)} />
          {!text && <Comes onPick={(one) => write(`${one}. `)} />}
        </>
      )}
      <footer>
        {made && (
          <button type="button" aria-label="Back to your words" title="Back to your words" onClick={() => setMade(undefined)}>
            <HugeiconsIcon icon={ArrowTurnBackwardIcon} size={18} />
          </button>
        )}
        {KINDS.map(({ kind, label, icon }) => (
          <button key={kind} type="button" aria-pressed={made?.kind === kind} disabled={busy || !text.trim()} onClick={() => make(kind)}>
            <HugeiconsIcon icon={icon} size={16} />
            {label}
          </button>
        ))}
      </footer>
    </div>
  );
}
