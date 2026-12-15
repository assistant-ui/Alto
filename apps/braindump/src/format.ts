// Turns a dump into one of its three shapes with appOS's AI (appos.LanguageModel: the model the person set up, on
// their key). The answer is asked for as JSON, so the page draws it itself: nothing the model writes is shown as HTML.
import { appos } from "@assistant-ui/appos";
import type { Kind } from "../backend/src/host";
import { ask, evaluationItems, OPTION_SEP, read, schema, system, tagged } from "./prompt";

/** `note`: something the person should know about how it was made (local development only). */
export type Formatted = { title: string; items: string[]; note?: string };

/** A stand-in for local development, where no appOS shell is around the page to reach a model: a plain split. */
function rough(kind: Kind, text: string, note: string): Formatted {
  const sentences = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const idea = (sentences[0] ?? "").slice(0, 120);
  if (kind === "stickies")
    return {
      title: "",
      items: sentences
        .slice(0, 12)
        .map((t, i) =>
          tagged(/\?$|\b(maybe|not sure|unsure)\b/i.test(t) ? "question" : /\b(but|problem|worried|too)\b/i.test(t) ? "concern" : /\b(need to|have to|should)\b/i.test(t) ? "todo" : /\b(want|like|love|favorite)\b/i.test(t) ? "want" : "idea", t),
        ),
      note,
    };
  if (kind === "evaluate")
    return {
      title: idea.replace(/[.!?]+$/, "").slice(0, 60),
      items: evaluationItems({
        summary: "This is where the short version goes: what holds up, what doesn't, and where that leaves you.",
        thoughts: sentences.slice(0, 5).map((thought) => ({ thought, take: "A take needs appOS's AI. In appOS this says whether the thought holds up, and why." })),
        options: [`Option one${OPTION_SEP}a note on it`, "Option two", "Option three"],
        questions: sentences.filter((t) => t.endsWith("?")).slice(0, 2).map((question) => ({ question, guess: "A best guess" })),
      }),
      note,
    };
  if (kind === "bullets") return { title: idea, items: sentences.slice(0, 4), note };
  const paragraphs: string[] = [];
  for (let i = 0; i < sentences.length; i += 3) paragraphs.push(sentences.slice(i, i + 3).join(" "));
  return { title: (sentences[0] ?? "Write-up").replace(/[.!?]+$/, "").slice(0, 60), items: paragraphs.slice(0, 5), note };
}

/** `text` as `kind`. Throws with a message for the person when AI can't be reached. */
export async function format(kind: Kind, text: string): Promise<Formatted> {
  let available = false;
  try {
    available = (await appos.LanguageModel.availability()) === "available";
  } catch {
    // Outside appOS.
  }
  if (!available) {
    if (import.meta.env.DEV) return rough(kind, text, "No AI outside appOS: this is a plain split of your text.");
    throw new Error("AI isn't available. Turn it on for Brain Dump in appOS Settings.");
  }
  // The stronger model for every shape: the small one misread dumps, and getting what they meant is the whole job.
  const model = "claude-sonnet-5-5";
  const session = await appos.LanguageModel.create({ initialPrompts: [{ role: "system", content: system(kind) }], model });
  try {
    return read(kind, await session.prompt(ask(kind, text), { responseConstraint: schema(kind) }));
  } finally {
    session.destroy();
  }
}
