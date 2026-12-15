// What the model is asked, and how its answer is read (format.ts asks appOS's AI with it).
import type { Kind } from "../backend/src/host.ts";

/** What a dump is and how to read one, whatever is made of it. */
const READING = [
  "You work on a brain dump for its author. A brain dump is someone thinking out loud: usually dictated, so the text arrives as a speech recognizer heard it, with no punctuation, capitals in odd places, filler (um, like, I don't know, lol), false starts, repeats, and words it misheard.",
  "First work out what they meant. Read past the transcription: fix the capitals and punctuation, and where a phrase makes no sense as written, use the rest of the dump to recover the word they most likely said. If you can't tell, leave that fragment out; never guess at a new idea. Spell names of products and companies the way the dump most plausibly means them, and the same way every time.",
].join("\n\n");

/** For the three shapes that only tidy: nothing of the model's own goes in. */
const FAITHFUL =
  "Then write it in their voice: first person where they spoke in first person, plain words, their own terms. Keep every distinct thought, including the reasons behind it. A thing they are unsure about stays unsure: write it as an open question or a doubt, don't settle it for them. Add no ideas, facts, advice or conclusions of your own, and don't comment on the dump or mention that it was one.";

/** For Evaluate: the model thinks along, and says what it thinks. */
const THINKING_ALONG =
  "Then think it through with them, the way a sharp colleague who listened closely would. Their thoughts stay theirs: restate each one faithfully, in their terms. Your own judgement goes only where it is asked for, and there be direct: say what holds up and why, where the catch is, and where you disagree. Be specific to their situation, never generic advice. No flattery and no hedging; if a thought is good, say what makes it good.";

const LANGUAGE = "Answer in the dump's language.";

export const system = (kind: Kind) => [READING, kind === "evaluate" ? THINKING_ALONG : FAITHFUL, LANGUAGE].join("\n\n");

/** The line shown above the bullets. */
const IDEA = `In "title", put the main idea of the whole dump, so they see at a glance what it was about: one plain sentence, at most 20 words, that names the topic first and then where they lean or what they are stuck on (the shape of "Naming the product: I like X, but Y gives me doubts"). The items then don't repeat it.`;

export const ASK: Record<Kind, string> = {
  stickies: `Turn this dump into sticky notes: the notes they would have written themselves if they had stopped to think.
First count the separate points the dump really makes. A few sentences usually make one or two; a long ramble can make up to twelve. Write one note per point and no more: never two notes that say the same thing in different words, never a note that only announces the subject, never a note to fill space. One good note beats four thin ones.
Each note states the point itself, complete: what they think, with the reason or the detail that makes it theirs (the names, the example, the comparison they made). It must make sense to someone who never saw the dump. One or two sentences, at most 28 words. Most important first.
Give each note the type that fits how they said it:
- "want": something they like, want, or have settled on.
- "concern": a problem, a drawback, a reason against, something that bothers them.
- "question": something still open: a thing they ask, doubt, or go back and forth on. Write it as a question.
- "todo": something they say they will do or need to do. Start it with the verb.
- "idea": every other thought: a possibility, an observation, a fact.`,
  bullets:
    "Give the bullets someone needs to follow this dump's thinking: 3 to 6 bullets, one or two plain sentences each. Cover what it is about, what they lean toward and why, what holds them back, and what is still undecided. Keep them in an order that reads as one line of thought. " + IDEA,
  writeup:
    "Write this dump up so a colleague could read it cold: a short, specific title, then 2 to 5 paragraphs in full sentences. Start with what the question is, then their thinking and reasons grouped by topic, and end with what is still open. Clear and plain, not stiff.",
  evaluate: `Evaluate this dump for them.
- "title": what it is about, in a few words.
- "summary": the short version, one or two sentences: which thread is the strong one, what doesn't hold, and where that leaves them.
- "thoughts": each distinct thought in the dump, 3 to 7 of them, most important first. "thought" restates it crisply in their words, at most 18 words. "take" is your honest read of it, at most 35 words, opening with the verdict in a few words ("Strongest thread here.", "Good instinct.", "Pushback:") and then the reason.
- "options": whenever they are trying to name something or choose between things (a name, an approach, a plan), this list is the heart of the answer: 4 to 7 concrete candidates. Every candidate they mentioned comes first, then two or three of your own that fit their reasoning. "name" is the candidate itself, exactly as it would be used; "note" says in a few words what speaks for or against it. Only when the dump has no choice in it at all is this an empty list.
- "questions": the one to three questions whose answers would settle this. "guess" is your best guess at the answer, in a few words.`,
};

/** What a sticky can be: its colour on the page (styles.css). */
export const NOTE_TYPES = ["topic", "idea", "want", "concern", "question", "todo"] as const;
export type NoteType = (typeof NOTE_TYPES)[number];

/** A sticky is kept as one string, its type in front: "[question] Is it for developers?". */
export const tagged = (type: NoteType, text: string) => `[${type}] ${text}`;
export function untagged(item: string): { type: NoteType; text: string } {
  const m = /^\[(\w+)\] ([\s\S]*)$/.exec(item);
  return m && (NOTE_TYPES as readonly string[]).includes(m[1]) ? { type: m[1] as NoteType, text: m[2] } : { type: "idea", text: item };
}

const TEXT_SCHEMA = {
  type: "object",
  properties: { title: { type: "string" }, items: { type: "array", items: { type: "string" } } },
  required: ["title", "items"],
  additionalProperties: false,
} as const;

const NOTES_SCHEMA = {
  type: "object",
  properties: {
    notes: {
      type: "array",
      items: {
        type: "object",
        // No "topic": a note that only names the subject says nothing (older results may still hold one).
        properties: { type: { type: "string", enum: NOTE_TYPES.filter((t) => t !== "topic") }, text: { type: "string" } },
        required: ["type", "text"],
        additionalProperties: false,
      },
    },
  },
  required: ["notes"],
  additionalProperties: false,
} as const;

const pair = (a: string, b: string) => ({
  type: "array",
  items: { type: "object", properties: { [a]: { type: "string" }, [b]: { type: "string" } }, required: [a, b], additionalProperties: false },
});

const EVALUATE_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    summary: { type: "string" },
    thoughts: pair("thought", "take"),
    options: pair("name", "note"),
    questions: pair("question", "guess"),
  },
  required: ["title", "summary", "thoughts", "options", "questions"],
  additionalProperties: false,
} as const;

export const schema = (kind: Kind) => (kind === "stickies" ? NOTES_SCHEMA : kind === "evaluate" ? EVALUATE_SCHEMA : TEXT_SCHEMA);

/** What an evaluation is made of, kept as an output's items in order, each with what it is in front: "[take] …". */
export const EVALUATION_PARTS = ["summary", "thought", "take", "option", "question", "guess"] as const;
export type EvaluationPart = (typeof EVALUATION_PARTS)[number];

export type Evaluation = {
  summary: string;
  thoughts: { thought: string; take: string }[];
  /** A candidate, and after OPTION_SEP what speaks for or against it. */
  options: string[];
  questions: { question: string; guess: string }[];
};

/** Between an option's name and its note, as outputs keep it. Copied as "name: note". */
export const OPTION_SEP = " \u2014 ";

/** An option's name, and its note ("" when it has none). */
export function optionParts(option: string): { name: string; note: string } {
  const at = option.indexOf(OPTION_SEP);
  return at < 0 ? { name: option, note: "" } : { name: option.slice(0, at), note: option.slice(at + OPTION_SEP.length) };
}

/** An evaluation as an output's items. */
export function evaluationItems(e: Evaluation): string[] {
  const items: [EvaluationPart, string][] = [
    ["summary", e.summary],
    ...e.thoughts.flatMap((t): [EvaluationPart, string][] => [
      ["thought", t.thought],
      ["take", t.take],
    ]),
    ...e.options.map((o): [EvaluationPart, string] => ["option", o]),
    ...e.questions.flatMap((q): [EvaluationPart, string][] => [
      ["question", q.question],
      ["guess", q.guess],
    ]),
  ];
  return items.filter(([, text]) => text.trim()).map(([part, text]) => `[${part}] ${text.trim()}`);
}

/** An output's items as the evaluation they keep: a take belongs to the thought before it, a guess to the question before it. */
export function evaluationOf(items: readonly string[]): Evaluation {
  const e: Evaluation = { summary: "", thoughts: [], options: [], questions: [] };
  for (const item of items) {
    const m = /^\[(\w+)\] ([\s\S]*)$/.exec(item);
    const [part, text] = m ? [m[1], m[2]] : ["thought", item];
    if (part === "summary") e.summary = text;
    else if (part === "thought") e.thoughts.push({ thought: text, take: "" });
    else if (part === "take" && e.thoughts.length) e.thoughts[e.thoughts.length - 1].take = text;
    else if (part === "option") e.options.push(text);
    else if (part === "question") e.questions.push({ question: text, guess: "" });
    else if (part === "guess" && e.questions.length) e.questions[e.questions.length - 1].guess = text;
  }
  return e;
}

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const rows = (v: unknown) => (Array.isArray(v) ? v.filter((r): r is Record<string, unknown> => !!r && typeof r === "object") : []);

/** The model's answer, checked: text only, and never empty. */
export function read(kind: Kind, answer: string): { title: string; items: string[] } {
  let got: { title?: unknown; items?: unknown; notes?: unknown; summary?: unknown; thoughts?: unknown; options?: unknown; questions?: unknown };
  try {
    got = JSON.parse(answer) as typeof got;
  } catch {
    // The answer follows its schema, so JSON that doesn't parse stopped short (an output or spend limit).
    throw new Error("The AI's answer was cut off. Try again, or shorten the dump.");
  }
  let items: string[];
  if (kind === "stickies") {
    const typed = rows(got.notes)
      .filter((n) => text(n.text))
      .map((n) => ({ type: untagged(`[${String(n.type)}] x`).type, text: text(n.text) }));
    // Kept in the model's order, most important first; the page groups them by type when colours are on.
    items = typed.map((n) => tagged(n.type, n.text));
  } else if (kind === "evaluate") {
    const thoughts = rows(got.thoughts)
      .map((t) => ({ thought: text(t.thought), take: text(t.take) }))
      .filter((t) => t.thought);
    if (!thoughts.length) throw new Error("The model gave nothing back. Try again.");
    items = evaluationItems({
      summary: text(got.summary),
      thoughts,
      options: rows(got.options)
        .filter((o) => text(o.name))
        .map((o) => (text(o.note) ? `${text(o.name)}${OPTION_SEP}${text(o.note)}` : text(o.name))),
      questions: rows(got.questions)
        .map((q) => ({ question: text(q.question), guess: text(q.guess) }))
        .filter((q) => q.question),
    });
  } else items = Array.isArray(got.items) ? got.items.filter((i): i is string => typeof i === "string" && !!i.trim()).map((i) => i.trim()) : [];
  if (!items.length) throw new Error("The model gave nothing back. Try again.");
  return { title: kind !== "stickies" ? text(got.title) : "", items };
}

export const ask = (kind: Kind, text: string) => `${ASK[kind]}\n\n<dump>\n${text}\n</dump>`;
