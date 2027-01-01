import { notDone, revsOfParts, unreadParts } from "alto-ui/as-seen";
import { tooling, type Change as Said, type OwnTool } from "alto-ui/assistant";
import { fileLines, losing } from "alto-ui/gone";
import type { useStatewire } from "statewire";
import type { Commands, State } from "../backend/src/host";
import { draftOf, EXAMPLE, lostNote, packagesOf, svgOf, type Component, type Draft, type SandboxFile } from "../shared/item";
import { HOME } from "./home";
import { readKit, tokensOf } from "./kit-inspector";
import { pageOf } from "./view";

/** What the assistant works on, as the page has it now: the page says, each time it draws. */
export type Desk = {
  /** The file's components, and what changes them for who can. */
  components: Component[];
  commands?: ReturnType<typeof useStatewire<State | undefined, Commands>>["commands"];
  /** Hears of a component it added. */
  onAdded?: (id: string) => void;
  /** The component the person is writing. `name`: the one it changes; none for a new one. */
  open?: { name?: string; draft: Draft; write: (draft: Draft) => void };
};

export const COMMANDS = `An icon's box has Copy SVG. Its command is in its full view. Other components have their command under them, with a button to copy it. One of Alto's is npx shadcn@latest add ${HOME}/<name>.json. A team's needs an address that works for an hour, which only the copy button makes.`;
export const AFTER_ADD = "Say in a sentence what you made. Unless it is an icon, tell them that Run shows it.";

/** The tokens a component of any kind is likely to need. */
const LOOK = ["--ground", "--surface", "--ink", "--ink-2", "--ink-3", "--line", "--hover", "--press", "--track", "--solid", "--on-solid", "--tint", "--on-tint", "--blue", "--danger", "--danger-soft", "--shadow-card", "--shadow-menu", "--ease"];
export const codeGuide = () => `
How to write a component:
- TypeScript, in a .tsx file called what the component is, which exports it by name, with props that have sensible defaults. The file starts with "use client"; so that a Next.js page can import it. Its styles go in a .css file beside it, which it imports. Split it further only where that helps.
- It can import react, react-dom, @ui-sdk/react/<part> (menus, dialogs, tabs and the like), @hugeicons/react (HugeiconsIcon, whose icon prop takes an icon), @hugeicons/core-free-icons, @paper-design/shaders-react (the moving color of Alto's Orb), and diagrammatic with diagrammatic/interactive (Alto's charts). Another package installs, but then it can't be shown here. No Tailwind.
- An icon is one .svg file and nothing else. It shows as a picture with nothing to run, beside the other icons. It has a viewBox, and its colors are in it.
- It stands by itself: it can't import Alto's components or another of the team's. To make one like them, or with one of them in it, read that one first and write what is needed of it, code and CSS, into the new files.
- Start every class with the component's name, as other CSS is on the page too. Style nothing outside it.
- ${EXAMPLE} shows it and isn't installed: only JSX, with no imports, that uses what the files export, such as <PriceCard plan="Pro" />. Add one where the component needs props or children to look like something, with believable content.
- Unless they ask for another look, it looks like Alto's: Geist, falling back to system-ui; text of 13 or 14px at weight 400, and 500 for what stands out, never bolder; quiet greys, one solid button at most; hairlines and soft shadows, not heavy borders; round corners (999px for a button or a field, 16px for a card); space in steps of 4px; no gradients. Small motion, and none under prefers-reduced-motion.
- It works in light and dark, with light-dark(), from the keyboard with a focus ring that shows, and at 320px wide. Buttons without words have an aria-label.
- Alto's values, one or for light and dark. They aren't defined in a project: write the values, not the names.
${JSON.stringify(tokensOf(LOOK))}`;

export const listed = ({ name, title, about }: Component) => ({ name, title, ...(about && { about }) });
const byPath = (files: readonly SandboxFile[]) => Object.fromEntries(files.map(({ path, text }) => [path, text]));

/** One of the team's as the model reads it. `rev`: which save of it that is. */
const whole = ({ name, title, about, files, version }: Component) => ({ name, title, about, files: byPath(files), rev: version });
/** What the person is writing as the model reads it, with the rev of each part of it. */
const inEditor = ({ name, draft }: NonNullable<Desk["open"]>) => ({ ...(name ? { name } : { new: true }), title: draft.title, about: draft.about, files: byPath(draft.files), revs: revsOfParts(partsOf(draft)) });

const FILES = {
  type: "object",
  description: "Files by path, each its whole text, or null to take it out. Files left out stay as they are.",
  additionalProperties: { type: ["string", "null"] },
};
const WORDS = {
  title: { type: "string", description: "What people call it, up to 60 characters: Price card." },
  about: { type: "string", description: "When to use it, in a sentence." },
};
type Change = { title?: string; about?: string; files?: Record<string, string | null> };

/** A component with what the model changes of it, checked: its code is read, never run. */
async function changed(was: Draft, { title = was.title, about = was.about, files = {} }: Change): Promise<Draft> {
  const all = { ...byPath(was.files), ...files };
  const draft = draftOf({ title, about, files: Object.entries(all).flatMap(([path, text]) => (text === null ? [] : [{ path, text }])) });
  const svg = svgOf(draft.files);
  if (svg) {
    if (new DOMParser().parseFromString(svg.trim(), "image/svg+xml").querySelector("parsererror")) throw new Error("The SVG can't be read.");
    return draft;
  }
  const wrong = new DOMParser().parseFromString(await pageOf(draft.files), "text/html").querySelector("body > .sandbox-error");
  if (wrong) throw new Error(`The code can't be read. ${wrong.textContent}`);
  return draft;
}
/** What there is of a draft to change, each by its key: a file's is its path after a stroke, which its title and its words have none of. */
const partsOf = ({ title, about, files }: Draft): Record<string, string> => ({ title, about, ...Object.fromEntries(files.map(({ path, text }) => [`/${path}`, text])) });
/** What a change writes, by those keys: null for a file it takes out. */
const writtenBy = ({ files = {}, ...words }: Change): Record<string, string | null> => ({ ...words, ...Object.fromEntries(Object.entries(files).map(([path, text]) => [`/${path}`, text])) });
const unreadIn = (draft: Draft, to: Record<string, string | null>, revs: unknown) => unreadParts(partsOf(draft), to, revs, (key) => (key.startsWith("/") ? `File ${key.slice(1)}` : `Its ${key}`));
/** What it does to a draft, for the person to be asked where it takes away what is there. */
function changeOf(title: string, draft: Draft, to: Record<string, string | null>): Said {
  const was = partsOf(draft);
  const parts = Object.keys(to).filter((key) => was[key] !== (to[key] ?? undefined));
  const lines = parts.flatMap((key) => {
    const now = to[key] ?? undefined;
    return key.startsWith("/") ? fileLines(key.slice(1), was[key], now) : [{ was: was[key], now }];
  });
  return { title, lines, loses: parts.some((key) => losing(was[key], to[key] ?? undefined)) };
}
/** What the preview can't load, and what isn't there wherever it is installed, so the model can say so or put it right. */
const missing = (draft: Draft) => {
  const packages = packagesOf(draft.files).filter((name) => !name.startsWith("@hugeicons/") && !["@ui-sdk/react", "@paper-design/shaders-react", "diagrammatic"].includes(name));
  const note = [
    packages.length && `Run can't show it: ${packages.join(", ")} isn't here. It installs with its packages all the same.`,
    lostNote(draft.files),
  ].filter(Boolean);
  return note.length ? { note: note.join(" ") } : {};
};

/** A write names the rev of what it changes, as the model got it (alto-ui/as-seen): nothing here keeps what it was shown. */
export function toolsOf(desk: () => Desk): OwnTool[] {
  const tool = tooling("Read one of the parts it needs by its name instead.");
  const mine = (name: unknown): Component => {
    const found = desk().components.find((c) => c.name === name);
    if (!found) throw new Error(`The team has no component called ${String(name)}.`);
    return found;
  };
  const read = tool({
    name: "read",
    description: "A component's code, as it is now. One of Alto's comes with the parts it is made of, their CSS and the values of the tokens in it.",
    inputSchema: {
      type: "object",
      properties: { from: { type: "string", enum: ["team", "alto"] }, name: { type: "string", description: "Its name as listed, such as date-picker, or that of a part another read named." } },
      required: ["from", "name"],
      additionalProperties: false,
    },
    act: async ({ from, name }: { from: string; name: string }) => {
      if (from === "alto") return await readKit(name);
      const component = mine(name);
      return whole(component);
    },
  });
  const add = tool({
    name: "add",
    description: "Adds a component to the team's registry, for everyone on it. Answers the name it installs as, and its rev.",
    inputSchema: { type: "object", properties: { ...WORDS, files: { ...FILES, description: "Its files by path, each its whole text." } }, required: ["title", "about", "files"], additionalProperties: false },
    act: async (change: Change) => {
      const { commands, onAdded } = desk();
      if (!commands) throw new Error("Only the registry's owner and editors add components.");
      const draft = await changed({ title: "", about: "", files: [] }, change);
      const id = crypto.randomUUID();
      const { name, version } = await commands.add(id, draft);
      onAdded?.(id);
      return { name, rev: version, ...missing(draft) };
    },
  });
  const save = tool({
    name: "save",
    description: "Changes one of the team's components, for everyone. Read it first, and send the rev that gave. Send only what changes. Answers its new rev.",
    inputSchema: { type: "object", properties: { name: { type: "string", description: "Its name as listed. It stays, whatever the title becomes." }, rev: { type: "integer", description: "Its rev, as read, add or save answered it." }, ...WORDS, files: FILES }, required: ["name", "rev"], additionalProperties: false },
    change: ({ name, rev, ...change }: Change & { name: string; rev: number }) => {
      const was = desk().components.find((c) => c.name === name);
      return was && was.version === rev ? changeOf(`Change ${was.title}`, was, writtenBy(change)) : undefined;
    },
    act: async ({ name, rev, ...change }: Change & { name: string; rev: number }) => {
      const { commands } = desk();
      if (!commands) throw new Error("Only the registry's owner and editors change components.");
      const was = mine(name);
      if (rev !== was.version) throw new Error("This component isn't as you read it: it was saved since. Read it again, then save.");
      const draft = await changed(was, change);
      const { version } = await commands.save(was.id, rev, draft);
      return { saved: true, rev: version, ...missing(draft) };
    },
  });
  const write = tool({
    name: "write",
    description: "Changes the component the person is writing, in their editor. Send only what changes, with the rev of each part that is there already. Where they changed one since, nothing is written, and the refusal has what it says now. Answers the new revs of what it wrote. They save it themselves.",
    inputSchema: { type: "object", properties: { ...WORDS, files: FILES, revs: { type: "object", additionalProperties: { type: "string" }, description: 'The rev of each part it changes, by its key as revs has them: title, about, and a file by its path after a stroke, "/price-card.tsx". None for a new file.' } }, additionalProperties: false },
    change: ({ revs, ...change }: Change & { revs?: unknown }) => {
      const { open } = desk();
      return open && !unreadIn(open.draft, writtenBy(change), revs).length ? changeOf("Change the component in the editor", open.draft, writtenBy(change)) : undefined;
    },
    act: async ({ revs, ...change }: Change & { revs?: unknown }) => {
      const { open } = desk();
      if (!open) throw new Error("They closed the editor.");
      // A file comes whole: what they typed in it since the model read it would go.
      const to = writtenBy(change);
      const unread = unreadIn(open.draft, to, revs);
      if (unread.length) throw new Error(notDone(...unread));
      const draft = await changed({ ...open.draft, title: open.draft.title || "Component" }, change);
      // As it is by now: they may have typed on while the code was read.
      const now = desk().open;
      if (!now) throw new Error("They closed the editor.");
      if (JSON.stringify(now.draft) !== JSON.stringify(open.draft)) throw new Error("They typed there meanwhile, so nothing was written. Send it again.");
      const made = { ...draft, title: change.title === undefined ? open.draft.title : draft.title };
      now.write(made);
      const wrote = partsOf(made);
      return { written: true, revs: revsOfParts(Object.fromEntries(Object.keys(to).flatMap((key) => (wrote[key] === undefined ? [] : [[key, wrote[key]]])))), ...missing(draft) };
    },
  });
  const readDraft = tool({
    name: "read_draft",
    description: 'The component the person is writing in the editor now, which "this" is. Only they see it until they save it, with the button at the top right. It comes with the revs that a change to it needs. The others can\'t be changed meanwhile.',
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    act: () => {
      const { open } = desk();
      if (!open) throw new Error("They closed the editor.");
      return inEditor(open);
    },
  });
  const { commands, open } = desk();
  return open ? [read, readDraft, write] : commands ? [read, add, save] : [read];
}
