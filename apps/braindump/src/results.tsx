// Formatted dump outputs (stickies, bullets, write-up, evaluation) and plain-text clipboard export.
import { Button } from "alto-ui";
import { useCopy } from "alto-ui/use-copy";
import { Copy } from "lucide-react";
import { useState } from "react";
import type { Output } from "../backend/src/host";
import { evaluationOf, type NoteType, optionParts, untagged } from "./prompt";

/** What each sticky colour means, in the order the notes are read and the key under them lists them. */
const NOTE_NAMES: [NoteType, string][] = [
  ["topic", "Topic"],
  ["want", "Want"],
  ["idea", "Idea"],
  ["concern", "Concern"],
  ["question", "Question"],
  ["todo", "To do"],
];

/** An output as plain text, for the clipboard. */
function asText(o: Output): string {
  if (o.kind === "evaluate") {
    const e = evaluationOf(o.items);
    return [
      o.title,
      e.summary,
      ...e.thoughts.map(
        (t) => `- ${t.thought}${t.take ? `\n  Take: ${t.take}` : ""}`,
      ),
      e.options.length
        ? `Worth considering:\n${e.options.map(optionParts).map(({ name, note }) => `- ${name}${note ? `: ${note}` : ""}`).join("\n")}`
        : "",
      e.questions.length
        ? `Open questions:\n${e.questions.map((q) => `- ${q.question}${q.guess ? ` (best guess: ${q.guess})` : ""}`).join("\n")}`
        : "",
    ]
      .filter(Boolean)
      .join("\n\n");
  }
  if (o.kind === "writeup")
    return [o.title, ...o.items].filter(Boolean).join("\n\n");
  const list = o.items
    .map((i) => `- ${o.kind === "stickies" ? untagged(i).text : i}`)
    .join("\n");
  // The line over the bullets says what they don't repeat. Notes show no title.
  return o.kind === "bullets" && o.title ? `${o.title}\n\n${list}` : list;
}

const COLOURS_KEY = "braindump-colours";

/**
 * The notes, most important first, all on yellow paper. Colours is the person's choice (kept in this browser): each
 * note then takes its type's colour, the notes are grouped by type, and a key names the colours.
 */
function Stickies({ items }: { items: string[] }) {
  const [colours, setColours] = useState(
    () => localStorage.getItem(COLOURS_KEY) === "on",
  );
  const order = NOTE_NAMES.map(([type]) => type);
  const all = items.map(untagged);
  const notes = colours
    ? [...all].sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type))
    : all;
  const used = NOTE_NAMES.filter(([type]) => all.some((n) => n.type === type));
  return (
    <>
      <ul className="stickies">
        {notes.map((n, i) => (
          <li key={i} data-type={colours ? n.type : undefined}>
            {n.text}
          </li>
        ))}
      </ul>
      {used.length > 1 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-4">
          <button
            type="button"
            className="sticky-colours"
            aria-pressed={colours}
            onClick={() => {
              localStorage.setItem(COLOURS_KEY, colours ? "off" : "on");
              setColours(!colours);
            }}
          >
            Colour by type
          </button>
          {colours && (
            <ul aria-label="What the colours mean" className="sticky-key">
              {used.map(([type, name]) => (
                <li key={type} data-type={type}>
                  {name}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}

/** The arrow from a thought to the take on it. */
const Leads = () => (
  <svg
    className="eval-leads"
    viewBox="0 0 24 12"
    width="24"
    height="12"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    <path d="M1 6h21M17.5 1.5 22 6l-4.5 4.5" />
  </svg>
);

/**
 * Evaluate, drawn as a map read top to bottom along one line: what the dump is about, then each thought branching off
 * with an arrow to the honest take on it, then the candidates to weigh, then what is still open.
 */
function Evaluation({ title, items }: { title: string; items: string[] }) {
  const e = evaluationOf(items);
  return (
    <div className="eval-map">
      <div className="eval-root">
        {title && <h2>{title}</h2>}
        {e.summary && <p>{e.summary}</p>}
      </div>
      <h3 className="eval-stage">Your thinking</h3>
      {e.thoughts.map((t, i) => (
        <div key={i} className="eval-branch eval-pair">
          <p className="eval-thought">{t.thought}</p>
          {t.take && (
            <>
              <Leads />
              <p className="eval-take">{t.take}</p>
            </>
          )}
        </div>
      ))}
      {e.options.length > 0 && (
        <>
          <h3 className="eval-stage">Worth considering</h3>
          <ul className="eval-branch eval-options">
            {e.options.map((o, i) => {
              const { name, note } = optionParts(o);
              return (
                <li key={i}>
                  <strong>{name}</strong>
                  {note && <span>{note}</span>}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {e.questions.length > 0 && (
        <>
          <h3 className="eval-stage">Still open</h3>
          {e.questions.map((q, i) => (
            <div key={i} className="eval-branch eval-question">
              <p>{q.question}</p>
              {q.guess && <p className="eval-guess">Best guess: {q.guess}</p>}
            </div>
          ))}
        </>
      )}
    </div>
  );
}

export function Result({ output }: { output: Output }) {
  const { said, copy } = useCopy(asText(output));
  return (
    <article className="result">
      {output.kind === "bullets" && output.title && (
        <h2 className="writeup-title mb-6">{output.title}</h2>
      )}
      {output.kind === "stickies" && <Stickies items={output.items} />}
      {output.kind === "bullets" && (
        <div className="prose">
          <ul>
            {output.items.map((b, i) => (
              <li key={i}>{b}</li>
            ))}
          </ul>
        </div>
      )}
      {output.kind === "evaluate" && (
        <Evaluation title={output.title} items={output.items} />
      )}
      {output.kind === "writeup" && (
        <div className="prose">
          {output.title && <h2 className="writeup-title">{output.title}</h2>}
          {output.items.map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
      )}
      <Button
        variant="ghost"
        size="sm"
        className="mt-4 -ml-2 text-muted-foreground"
        onClick={copy}
      >
        <Copy />
        {said ?? "Copy"}
      </Button>
    </article>
  );
}
