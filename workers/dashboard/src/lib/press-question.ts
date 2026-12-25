// What Alto asks where a press decides something and it can't tell that the person's was in the app (first-open.ts
// framePresses: Safari and Firefox don't say): its own dialog, in its own words, instead of going by a guess. The app's
// name is all of it that shows.
import { type InstalledApp } from "./apps";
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
  ask: { heading: string; text: string; yes: string };
  answer: (yes: boolean) => void;
}

const prompts = promptQueue<PressPrompt>();
export const currentPressPrompt = prompts.current;
export const onPressPrompts = prompts.on;
/** The dialog's answer; dismissed is a no. */
export const answerPressPrompt = prompts.answer;

/** "Start Snake?", for an app a link or another app opened; whether they said yes. */
export async function askStart(app: InstalledApp): Promise<boolean> {
  const name = shownName(app.name, app.bundleId);
  const by = app.brought?.by;
  const opened = by ? `${shownName(by.name, by.did)} opened it.` : "You opened it from a link.";
  const [yes] = await prompts.ask({ name, icon: app.icon, appKey: app.key, by: authorLine(app), ask: { heading: `Start ${name}?`, text: `${opened} After you start it, it can connect to its server and ask you for access to things.`, yes: "Start" } });
  return yes;
}
