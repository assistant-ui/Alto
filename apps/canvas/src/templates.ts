// The boards a person can start from. Alto shows them on the app's start page, by their names in the manifest's
// alto.templates, each as the board it makes; picking one puts its items on a blank board (board.tsx), as copies with ids of
// their own. The first is the Welcome board, and each is about something people do in Alto: what it says of Alto has to stay
// true (apps/examples/gallery/docs). The rest of the words say what goes where, to be written over.
//
// Laid out on the board's grid of 24, about 1080 wide: a new board shows all of it at 100% on a laptop. A panel is
// locked, so what stands on it is dragged without it; its notes are as tall as their words need, so opening one changes nothing.
import { itemOf, type Fill, type Item } from "../shared/board";
import type { ById } from "../shared/geometry";
import { copies } from "./ops";
import { welcome } from "./welcome";

type Raw = Record<string, unknown>;
type Tone = "gray" | "yellow" | "green" | "teal" | "blue" | "purple" | "pink" | "orange";
const GAP = 24;

const text = (x: number, y: number, w: number, size: number, words: string, more?: Raw): Raw => ({ kind: "text", x, y, w, h: Math.ceil(size * 1.4 + 8), size, text: words, ...more });
/** What every board but Welcome starts with: its name, and how it is used. What is under them begins at TOP. */
const title = (name: string, about: string): Raw[] => [text(0, 0, 1056, 32, name, { bold: true }), text(0, 52, 1056, 18, about, { color: "gray" })];
const TOP = 120;
const head = (x: number, y: number, w: number, words: string, more?: Raw) => text(x, y, w, 18, words, { bold: true, ...more });
const note = (x: number, y: number, w: number, h: number, fill: Fill, words: string, more?: Raw): Raw => ({ kind: "note", x, y, w, h, fill, text: words, ...more });
const panel = (x: number, y: number, w: number, h: number, tone: Tone = "gray"): Raw => ({ kind: "shape", shape: "round", x, y, w, h, fill: `${tone}-soft`, lock: true });
const box = (id: string, x: number, y: number, w: number, h: number, tone: Tone, words: string, more?: Raw): Raw => ({ id, kind: "shape", x, y, w, h, fill: `${tone}-soft`, stroke: tone, sw: 1.5, bold: true, text: words, ...more });
const join = (from: string, to: string, more?: Raw): Raw => ({ kind: "line", from, to, color: "gray", ...more });

function map(): Raw[] {
  const parts: [name: string, tone: Tone, about: [string, string]][] = [
    ["Apps", "blue", ["Add them in Explore", "Make one with Chat"]],
    ["Files", "teal", ["Find them in Library", "Invite people with Share"]],
    ["Agents", "orange", ["Ask Alto on Home", "Connect one to a file"]],
  ];
  const line = { route: "elbow", end: "none" };
  return [
    ...title("Map of Alto", "Where things are. Add your own apps, files and agents to it."),
    box("alto", 0, TOP + 208, 240, 80, "purple", "Alto"),
    ...parts.flatMap(([name, tone, about], i) => [
      box(`part-${i}`, 408, TOP + 40 + i * 168, 240, 80, tone, name),
      join("alto", `part-${i}`, line),
      ...about.flatMap((words, n) => [
        box(`part-${i}-${n}`, 816, TOP + i * 168 + n * 80, 240, 64, tone, words, { stroke: "none", bold: false }),
        join(`part-${i}`, `part-${i}-${n}`, line),
      ]),
    ]),
  ];
}

function share(): Raw[] {
  const [one, two] = [TOP + 24, TOP + 264];
  const col = (i: number) => i * 288;
  return [
    ...title("Share a file", "Two ways to let someone in. Both of you need an Alto account."),
    box("file", col(0), one, 192, 96, "green", "Your file", { shape: "ellipse" }),
    box("share", col(1), one, 192, 96, "blue", "Choose Share"),
    join("file", "share"),
    box("ask", col(2), one - 24, 192, 144, "yellow", "Know their handle?", { shape: "diamond" }),
    join("share", "ask"),
    box("invite", col(3), one, 192, 96, "blue", "Invite them as Editor or Viewer"),
    join("ask", "invite"),
    text(col(2) + 212, one + 14, 56, 16, "Yes", { align: "center", color: "gray" }),
    box("accept", col(3), two, 192, 96, "green", "They accept on Home", { shape: "ellipse" }),
    join("invite", "accept"),
    box("link", col(2), two, 192, 96, "purple", "Turn on link access"),
    join("ask", "link"),
    text(col(2) + 104, one + 164, 48, 16, "No", { color: "gray" }),
    box("send", col(1), two, 192, 96, "purple", "Send them the invite link"),
    join("link", "send"),
    box("join", col(0), two, 192, 96, "green", "They choose Join", { shape: "ellipse" }),
    join("send", "join"),
  ];
}

function ideas(): Raw[] {
  const notes: [x: number, y: number, tone: Tone, rot: number, words: string][] = [
    [0, 144, "yellow", -2, "What do I still keep in a spreadsheet?"],
    [432, 120, "blue", 1, "An app I pay for, and use one part of"],
    [864, 144, "green", 2, "What do we keep track of in a group chat?"],
    [0, 504, "pink", 2, "What could an agent keep up to date for me?"],
    [432, 528, "blue", -1, "Something small, for one evening with friends"],
    [864, 504, "green", -2, "An app I have that is nearly right. Could I fork it?"],
  ];
  return [
    ...title("App ideas", "One idea to a note. Pick one, and describe it to Chat."),
    box("middle", 408, 312, 240, 144, "purple", "What app do I wish I had?", { shape: "ellipse", size: 18 }),
    ...notes.map(([x, y, tone, rot, words], i) => note(x, y, 192, 120, `${tone}-soft`, words, { id: `idea-${i}`, rot })),
    ...notes.map((_, i) => join("middle", `idea-${i}`, { route: "curve", end: "none" })),
  ];
}

function plan(): Raw[] {
  const parts: [name: string, tone: Tone, notes: [string, string]][] = [
    ["One file", "green", ["What is one file? A trip, a game, an event", "What is saved in it?"]],
    ["First screen", "blue", ["What do people see first?", "What is the one thing they do most?"]],
    ["People", "pink", ["Who opens a file together?", "What can an Editor change that a Viewer can't?"]],
    ["Agents", "orange", ["What can an agent read?", "What can it add or change?"]],
  ];
  return [
    ...title("Plan an app", "Eight questions to answer before you build it."),
    ...parts.flatMap(([name, tone, notes], i) => {
      const x = (i % 2) * (516 + GAP);
      const y = TOP + Math.floor(i / 2) * (216 + GAP);
      return [panel(x, y, 516, 216, tone), head(x + 18, y + 16, 480, name), ...notes.map((words, n) => note(x + 24 + n * 238, y + 64, 230, 128, "paper", words))];
    }),
  ];
}

function build(): Raw[] {
  const columns: [name: string, tone: Tone, cards: string[]][] = [
    ["To do", "gray", ["Add the draft to Home", "Send it to one friend", "Publish it, and copy the link"]],
    ["Doing", "blue", ["Ask Chat for the first screen", "Fix one thing at a time"]],
    ["To try", "orange", ["Open it with nothing in it, and on a phone"]],
    ["Done", "green", ["Pick the one thing it does", "Decide what one file is"]],
  ];
  return [
    ...title("Build an app", "Drag a card to the right as your app moves on."),
    ...columns.flatMap(([name, tone, cards], i) => {
      const x = i * (246 + GAP);
      return [
        panel(x, TOP, 246, 432),
        { kind: "shape", shape: "ellipse", x: x + 24, y: TOP + 27, w: 12, h: 12, fill: tone },
        head(x + 40, TOP + 16, 180, name),
        ...cards.map((words, row) => note(x + 16, TOP + 64 + row * 116, 214, 104, "paper", words)),
      ];
    }),
  ];
}

function roadmap(): Raw[] {
  const week = 152;
  const left = 144;
  /** Each bar: the week it begins in, from 0, how many it takes, and what it is. */
  const rows: [name: string, tone: Tone, bars: [number, number, string][]][] = [
    ["People", "purple", [[0, 1, "Ask around"], [3, 1.5, "Watch them use it"]]],
    ["App", "blue", [[0.5, 2, "First screen"], [3.5, 1.5, "Fix what they found"]]],
    ["Agents", "teal", [[2.5, 1.5, "Tools for agents"]]],
    ["Release", "orange", [[2, 1.5, "Send to friends"], [5, 1, "Publish"]]],
  ];
  return [
    ...title("App roadmap", "From an idea to a published app. Drag a bar to move it, or pull its side."),
    ...Array.from({ length: 6 }, (_, i) => text(left + i * week, TOP, week, 16, `Week ${i + 1}`, { align: "center", color: "gray" })),
    ...rows.flatMap(([name, tone, bars], i) => {
      const y = TOP + 48 + i * 104;
      return [
        head(0, y + 27, left, name),
        panel(left, y, week * 6, 88),
        ...bars.map(([from, long, words]) => ({ kind: "shape", x: left + from * week + 8, y: y + 16, w: long * week - 16, h: 56, fill: `${tone}-soft`, stroke: tone, sw: 1.5, bold: true, text: words })),
      ];
    }),
  ];
}

function feedback(): Raw[] {
  const columns: [name: string, tone: Tone, notes: string[]][] = [
    ["Works well", "green", ["What people open it for", "What they showed a friend", "What an agent got right"]],
    ["Confusing", "pink", ["Where they stopped", "A word nobody understood", "What was hard on a phone"]],
    ["Missing", "blue", ["Something two people asked for", "What they still do elsewhere", "What an agent couldn't do"]],
  ];
  return [
    ...title("App feedback", "Share this board with the people who tried your app, and write on it together."),
    ...columns.flatMap(([name, tone, notes], i) => {
      const x = i * (344 + GAP);
      return [
        panel(x, TOP, 344, 384),
        head(x + 18, TOP + 16, 308, name),
        // The last is left empty, to write on.
        ...[...notes, ""].map((words, n) => note(x + 24 + (n % 2) * 152, TOP + 64 + Math.floor(n / 2) * 152, 144, 144, `${tone}-soft`, words)),
      ];
    }),
  ];
}

function visit(): Raw[] {
  const steps: [name: string, does: string, mood: string, up: number, better: string][] = [
    ["Gets a link", "You invite them to a file of your app", "🤔", 72, "Say what the file is for"],
    ["Signs in", "Needs an Alto account to join", "😕", 120, "Tell them before you send it"],
    ["Joins", "Sees whose file it is, and chooses Join", "🙂", 56, "Give the file a clear name"],
    ["Changes it", "Adds something for everyone to see", "😌", 40, "Leave one easy thing to do"],
    ["Keeps the app", "Adds it to Home for files of their own", "🤩", 16, "Make a blank file easy to start"],
  ];
  const x = (i: number) => i * (192 + GAP);
  return [
    ...title("First visit", "Someone opens a file you shared from your app: what they do, how it feels, and how to help."),
    ...steps.map(([name], i) => box(`step-${i}`, x(i), TOP, 192, 56, "blue", name)),
    ...steps.slice(1).map((_, i) => join(`step-${i}`, `step-${i + 1}`, { end: "none" })),
    ...steps.map(([, does], i) => note(x(i), TOP + 80, 192, 80, "yellow-soft", does)),
    panel(0, TOP + 184, 1056, 200),
    ...steps.map(([, , mood, up], i) => ({ id: `mood-${i}`, kind: "shape", shape: "ellipse", x: x(i) + 64, y: TOP + 184 + up, w: 64, h: 64, fill: "paper", size: 28, text: mood })),
    ...steps.slice(1).map((_, i) => join(`mood-${i}`, `mood-${i + 1}`, { route: "curve", end: "none" })),
    ...steps.map(([, , , , better], i) => note(x(i), TOP + 408, 192, 80, "green-soft", better)),
  ];
}

const TEMPLATES: Record<string, () => readonly unknown[]> = {
  Welcome: () => welcome().items,
  "Map of Alto": map,
  "Share a file": share,
  "App ideas": ideas,
  "Plan an app": plan,
  "Build an app": build,
  "App roadmap": roadmap,
  "App feedback": feedback,
  "First visit": visit,
};

/** A template's items, for a new board, each over the one before it; undefined for a name that is none's. */
export function templateItems(name: string): Item[] | undefined {
  if (!Object.hasOwn(TEMPLATES, name)) return undefined;
  const items = TEMPLATES[name]!().flatMap((raw, i) => {
    const item = itemOf({ id: `item-${i}`, ...(raw as Raw), z: i + 1 });
    return typeof item === "string" ? [] : [item];
  });
  const byId: ById = new Map(items.map((item) => [item.id, item]));
  return copies(items, byId, 0, 0, 0);
}
