// A craft run: Craft Anything (github.com/storytold/craft-anything) studies a target and has its coding agent rebuild
// it. The run's prompt is the request, and its job says what to study (a web address, or none) and how: Clean room
// (only what a visitor sees) or Deep (it may read the target's code and files, so only a runner of the owner's takes
// it). The runner (runner/craft.ts) drives Craft Anything's MCP server in the run's container and reports its steps,
// its questions and its checks here as the run's progress; the page answers a question, and the runner hands the
// answer back to Craft Anything at its next report. On Ready the runner packs and signs the app Craft Anything built.

/** Where a run runs: a runner on a machine of the owner's, or Alto's own in the cloud. */
export const PLACES = { local: "This computer", cloud: "Alto Cloud" } as const;
export type Place = keyof typeof PLACES;
export const isPlace = (place: unknown): place is Place => typeof place === "string" && Object.hasOwn(PLACES, place);
/**
 * Where a new run may ask to run: this computer only until a cloud runner takes cloud runs (#280), or one would wait in
 * the queue for good. A run kept with cloud still reads and copies.
 */
export const OFFERED: readonly Place[] = ["local"];

export const MODES = { clean: "Clean room", deep: "Deep" } as const;
export type Mode = keyof typeof MODES;

/** A craft run's job. */
export interface Craft {
  /** The web address it studies; none: it builds from the request alone. */
  target?: string;
  mode: Mode;
}

/** Craft Anything's four steps, by its own names for them (workspace.rs, Step), and what the page calls each. */
export const STEPS = { study: "Study", build: "Build", check: "Check", done: "Ready" } as const;
export type Step = keyof typeof STEPS;

/** What a person answers a card with: a choice or text for a question, allow (and always) for an approval. */
export interface Answer {
  choice?: string;
  text?: string;
  allow?: boolean;
  always?: boolean;
}

/**
 * A question or approval Craft Anything is waiting on (its inbox's Request), as a card on the run's page. `answer` is
 * the page's, until the runner takes it (`sent`); `closed` once Craft Anything no longer waits on it, answered here or
 * not. A press after one that wasn't confirmed changes the answer, also one the runner took: that one is `taken` until the
 * runner's next look says which of them reached Craft Anything.
 */
export interface Card {
  id: string;
  kind: "question" | "approval";
  title: string;
  detail?: string;
  choices: string[];
  /** Whether a typed answer is taken too. */
  text: boolean;
  answer?: Answer;
  /** The id of the presses that gave the answer (alto-ui/once), when the page did. */
  once?: string;
  taken?: Answer;
  sent?: true;
  closed?: true;
}

/** One check of the build (Craft Anything's CheckResult), with the pictures it took as the run's images. */
export interface Check {
  round: number;
  check: string;
  passed: boolean;
  /** 0..100, higher is closer; absent when it wasn't compared. */
  similarity?: number;
  note: string;
  /** Its pictures' names, each served at /runs/<id>/images/<name>. */
  images: string[];
  claims: { title: string; passed: boolean; detail?: string }[];
}

/** A craft run's progress, as the runner last reported it. */
export interface Progress {
  /** Craft Anything's status (new, inspecting, building, checking, needs_you, ready, stopped) and its label. */
  status: string;
  label: string;
  step?: Step;
  note?: string;
  cards: Card[];
  checks: Check[];
}

/** What a runner reports at each look (the progress tool): Craft Anything's state, and its questions still waiting. */
export type Report = Omit<Progress, "cards"> & { questions: Omit<Card, "answer" | "once" | "taken" | "sent" | "closed">[] };

/** What a craft run may hold. */
export const CRAFT_LIMITS = {
  target: 2_000,
  cards: 200,
  checks: 100,
  /** A card's or check's text. */
  text: 4_000,
  choices: 20,
  images: 60,
  /** An image's name, and its bytes. */
  imageName: 100,
  image: 4 * 1024 * 1024,
} as const;

export const imageKey = (id: number, name: string) => `run-${id}-image-${name}`;
/** An image's name: letters, digits, dots, dashes and underscores, ending in its type. */
export const IMAGE_NAME = /^[\w.-]{1,96}\.(png|jpe?g|webp)$/;
export const imageType = (name: string) => (name.endsWith(".png") ? "image/png" : name.endsWith(".webp") ? "image/webp" : "image/jpeg");

/**
 * Why a craft job can't be queued, or undefined: a web address or none, and Deep only on this computer. Alto Cloud
 * runs only Clean room crafts of a web address: there, assistant-ui pays for the builder, so it rebuilds what anyone
 * can visit and nothing else.
 */
export function refusal(craft: Craft, place: Place): string | undefined {
  if (craft.mode !== "clean" && craft.mode !== "deep") return `A craft run's mode is ${Object.keys(MODES).join(" or ")}.`;
  if (craft.target !== undefined) {
    if (typeof craft.target !== "string" || craft.target.length > CRAFT_LIMITS.target) return `A target is a web address of at most ${CRAFT_LIMITS.target} characters.`;
    const url = URL.canParse(craft.target) ? new URL(craft.target) : undefined;
    if (url?.protocol !== "https:" && url?.protocol !== "http:") return `${JSON.stringify(craft.target)} isn't a web address (http or https).`;
  }
  if (craft.mode === "deep" && place !== "local") return "Deep reads the target's own code, so it runs only on this computer.";
  if (place === "cloud" && craft.target === undefined) return "Alto Cloud rebuilds a web address: give it one, or run on this computer.";
  return undefined;
}

/**
 * The progress after a runner's report: its state, the cards with each question still waiting kept as it was (with
 * the page's answer), new ones added and the ones no longer waiting closed; and the answers to hand the runner now,
 * which count as sent. `delivered`: the cards whose answers the runner says it handed Craft Anything; with it, every
 * other answer comes back at each report until it is, so one whose reply was lost on the way is handed again. One changed
 * after the runner took it goes in its place, or, where the first was delivered, the card says that one again.
 */
export function merge(before: Progress | undefined, report: Report, delivered?: ReadonlySet<string>): { progress: Progress; answers: (Answer & { id: string })[] } {
  const waiting = new Map(report.questions.map((q) => [q.id, q]));
  const cards: Card[] = (before?.cards ?? []).map(({ taken, ...c }) => {
    const card: Card = taken && (!delivered || delivered.has(c.id)) ? { ...c, answer: taken, sent: true } : c;
    return waiting.has(c.id) || c.closed ? card : { ...card, closed: true };
  });
  for (const q of report.questions) if (!cards.some((c) => c.id === q.id)) cards.push({ ...q });
  const answers: (Answer & { id: string })[] = [];
  for (const [i, c] of cards.entries()) {
    if (!c.answer || c.closed || (delivered ? delivered.has(c.id) : c.sent)) continue;
    answers.push({ id: c.id, ...c.answer });
    cards[i] = { ...c, sent: true };
  }
  const { questions: _, ...state } = report;
  return { progress: { ...state, cards: cards.slice(-CRAFT_LIMITS.cards) }, answers };
}
