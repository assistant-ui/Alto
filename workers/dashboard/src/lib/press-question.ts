// What Alto asks where a press decides something and it can't tell that the person's was in the app (first-open.ts
// framePresses: Safari and Firefox don't say), instead of going by a guess; and before Chat deletes old conversations,
// whatever was pressed (old-chats.ts). Its own dialog, in its own words: of the app, its name alone shows.
import { getApp } from "../apps/records/store";
import type { InstalledApp } from "../apps/records/model";
import { authorLine } from "./publisher";
import { promptQueue } from "./prompt-queue";
import { shownName } from "./shown-name";

export interface PressPrompt {
  id: number;
  /** The app, as Alto shows it, and who made it. */
  name: string;
  icon?: string;
  appKey: string;
  by: string;
  /** What its yes does in the very press, as a page opens only from one. */
  go?: () => void;
  /** `address`: a whole one, as text in a box of its own. `list`: what it is about, by names Alto itself has for them. */
  ask: { heading: string; text: string; address?: string; list?: string[]; yes: string };
  answer: (yes: boolean) => void;
}

const prompts = promptQueue<PressPrompt>();
export const currentPressPrompt = prompts.current;
export const onPressPrompts = prompts.on;
/** The dialog's answer; dismissed is a no. */
export const answerPressPrompt = prompts.answer;

/** Asks about `app`, by the name Alto shows it by; whether they said yes. */
async function askAbout(app: InstalledApp, ask: (name: string) => PressPrompt["ask"], go?: () => void): Promise<boolean> {
  const name = shownName(app.name, app.bundleId);
  const [yes] = await prompts.ask({ name, icon: app.icon, appKey: app.key, by: authorLine(app), ask: ask(name), go });
  return yes;
}

/** "Start Snake?", for the app `id`, which a link or another app opened: by its record as it is now, as one that runs may have been opened by another since. */
export async function askStart(id: string): Promise<boolean> {
  const app = await getApp(id);
  if (!app) return false;
  return askAbout(app, (name) => {
    const { brought } = app;
    // One that is on their Home from another device keeps no word of which it was.
    const opened = !brought ? "A link or another app opened it." : brought.by ? `${shownName(brought.by.name, brought.by.did)} opened it.` : brought.as === "try" ? "You opened it to try it." : "You opened it from a link.";
    return { heading: `Start ${name}?`, text: `${opened} After you start it, it can connect to its server and ask you for access to things.`, yes: "Start" };
  });
}

/** "Open this link?": `open` runs in the press on Open. */
export const askLink = (app: InstalledApp, url: string, open: () => void): Promise<boolean> =>
  askAbout(app, (name) => ({ heading: "Open this link?", text: `${name} asks to open this page in a new tab:`, address: url, yes: "Open" }), open);

/** Whether Chat may read the old conversations. */
export const askReadChats = (chat: InstalledApp): Promise<boolean> =>
  askAbout(chat, (name) => ({ heading: `Let ${name} read your earlier conversations?`, text: `They are in this browser. ${name} shows them to you and can move them to your account.`, yes: "Let it read them" }));

/** Whether those from before Alto kept accounts apart are theirs, for Chat to have them. */
export const askMineChats = (chat: InstalledApp): Promise<boolean> =>
  askAbout(chat, (name) => ({ heading: "Are the earlier chats in this browser yours?", text: `If they are, ${name} shows them to you and can move them to your account. Nobody else can see them here afterwards.`, yes: "They're mine" }));

const TITLES = 3;
/** Whether these may be deleted, by the titles of all of them. */
export const askDropChats = (chat: InstalledApp, titles: readonly string[]): Promise<boolean> =>
  askAbout(chat, (name) => ({
    heading: `Delete ${titles.length === 1 ? "this conversation" : `${titles.length} conversations`}?`,
    text: `${name} asks to delete ${titles.length === 1 ? "it from this browser. It" : "these from this browser. They"} can't be brought back.`,
    list: titles.length > TITLES + 1 ? [...titles.slice(0, TITLES), `and ${titles.length - TITLES} more`] : [...titles],
    yes: "Delete",
  }));
