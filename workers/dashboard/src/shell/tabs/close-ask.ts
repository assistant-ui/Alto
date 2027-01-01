// Before the person closes tabs: whether an app in them still holds work that isn't saved, or says "not now", and if so,
// their word, asked once for all of them. Tabs that Alto closes itself (a deleted file's, one that another took the place of) aren't asked.
import { askBeforeSleep, getTabInfo, isHeld } from "./tabs";
import { HIDDEN_ANSWER_MS } from "../../apps/updates/build-moves";
import { workIn, workOfPage } from "../../apps/updates/saved-work";
import { askSure } from "../../files/trash/delete-question";

/** How long a tab that closes waits for its app's word: an app never holds a tab. One still saving by then is asked about, as one that says "not now". */
const CLOSE_MS = 1000;

/** Each open tab's frames: its app's, and those of other apps' pages it shows. A tab asleep, or one whose app is still loading, has none. */
const framesOf = new Map<string, () => HTMLIFrameElement[]>();

/** Tab `id` runs its app in `frames`, until what this returns is called. */
export function tabFrames(id: string, frames: () => HTMLIFrameElement[]): () => void {
  framesOf.set(id, frames);
  return () => void (framesOf.get(id) === frames && framesOf.delete(id));
}

/** Which of the tabs `ids` hold work of their app's that isn't known to be saved, by the look a sign-out has too. */
export async function unsavedTabs(ids: readonly string[]): Promise<Set<string>> {
  const work = await Promise.all(ids.map((id) => workIn(framesOf.get(id)?.() ?? []).catch(() => "unknown" as const)));
  return new Set(ids.filter((_, i) => work[i] !== "saved"));
}

/** The tabs whose close is being asked: a second press on one waits for the first. */
const asking = new Set<string>();

const listed = (names: string[], more: string) => (names.length === 1 ? names[0]! : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names[0]} and ${names.length - 1} more ${more}`);

/**
 * What the question says, each tab by name. `unsent`: those whose page sent something that no host has taken yet.
 * `notNow`: those with nothing unsent whose app says "not now", is still answering or has an AI call in flight.
 */
function question(unsent: string[], notNow: string[]): Parameters<typeof askSure>[0] {
  const one = unsent.length + notNow.length === 1;
  const text = [
    unsent.length > 0 && `Your last changes in ${listed(unsent, "tabs")} aren't saved yet. If you close ${unsent.length === 1 ? "it" : "them"} now, they may be lost.`,
    notNow.length > 0 && `${listed(notNow, "tabs")} ${notNow.length === 1 ? "isn't" : "aren't"} finished yet.`,
  ];
  const title = unsent.length ? (one ? `Close ${unsent[0]} without saving?` : "Close without saving?") : one ? `Close ${notNow[0]} now?` : "Close these tabs now?";
  return { title, text: text.filter(Boolean).join(" "), action: "Close anyway" };
}

/** What the pages of tab `id` hold, each app with CLOSE_MS to save and answer. */
const workOfTab = (id: string, answerMs?: number) => Promise.all((framesOf.get(id)?.() ?? []).map((f) => workOfPage(f, CLOSE_MS, answerMs)));

// Sleep takes the page as a close does, with nobody there to ask: a tab a close would ask about stays awake. So does one
// that plays, records, has a call running or holds text not known to be saved: a person who closes that tab means to end
// it. No person waits for sleep, so a page has HIDDEN_ANSWER_MS: one that gives no answer by then went wrong, and sleeps.
askBeforeSleep(async (id) => (await workOfTab(id, HIDDEN_ANSWER_MS).catch(() => [])).some((w) => w.unsent || w.notNow || w.busy || w.inUse));

/** Which of the tabs `ids` may close: all at once where nothing in them is held, else as the person says. An app with a say that hasn't answered in CLOSE_MS holds its tab for the question; a page that doesn't answer at all holds none. */
export async function mayClose(ids: readonly string[]): Promise<string[]> {
  const mine = ids.filter((id) => !asking.has(id));
  for (const id of mine) asking.add(id);
  try {
    const work = await Promise.all(mine.map((id) => workOfTab(id)));
    const unsent = mine.filter((_, i) => work[i]!.some((w) => w.unsent)).map((id) => getTabInfo(id)?.name ?? "a tab");
    const notNow = mine.filter((id, i) => !work[i]!.some((w) => w.unsent) && (isHeld(id, "ai") || work[i]!.some((w) => w.notNow || w.busy))).map((id) => getTabInfo(id)?.name ?? "A tab");
    if (!unsent.length && !notNow.length) return mine;
    return (await askSure(question(unsent, notNow))) ? mine : [];
  } catch {
    // The look itself failed: nothing holds a tab.
    return mine;
  } finally {
    for (const id of mine) asking.delete(id);
  }
}
