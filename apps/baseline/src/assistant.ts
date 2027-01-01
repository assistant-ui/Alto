import { tooling, type OwnTool } from "alto-ui/assistant";
import { markOf } from "alto-ui/as-seen";
import { losing } from "alto-ui/gone";
import { lay, standsAt } from "alto-ui/lay";
import { rebase } from "alto-ui/rebase";
import type { useStatewire } from "statewire";
import type { Commands, State } from "../backend/src/host";
import { MAX_CHARS } from "../shared/limits";

/** The most readings of notes that are kept, by their revs: far more than a conversation goes back to. */
const READ_MAX = 5000;
/** What each note said at the revs that went out with it. A rev stands for that text for good: several conversations can have it. */
export class Readings {
  #said = new Map<string, string>();
  /** The rev that goes out with what note `id` says. */
  give(id: number, text: string): string {
    const rev = markOf(text);
    const key = `${id} ${rev}`;
    this.#said.delete(key);
    this.#said.set(key, text);
    if (this.#said.size > READ_MAX) this.#said.delete(this.#said.keys().next().value!);
    return rev;
  }
  has = (id: number, rev: string): boolean => this.#said.has(`${id} ${rev}`);
  /** What the note said at the rev a call names. A call has to bring one. */
  of(id: number, rev: string): string {
    const said = this.#said.get(`${id} ${rev}`);
    if (said === undefined) throw new Error("There is no such rev of this note. Read the notes again, and send the rev it has there.");
    return said;
  }
}

/** One change of its own to a note: what the note said right before it, none for a note it added, and right after. `turn`: the answer it was made in. */
export type Wrote = { id: number; turn: string; from?: string; to: string };

/**
 * What a note says (`now`) with its changes taken back, the last one first: each by itself, so what anybody else
 * wrote before, between or after them stays. One whose words somebody wrote in since is `left` as it is.
 */
export function takenBack(wrote: readonly Pick<Wrote, "from" | "to">[], now: string): { text: string; left: boolean } {
  let left = false;
  for (const { from, to } of [...wrote].reverse()) {
    if (from === undefined) continue;
    // Where both changed the same words, lay would put the ones from before below theirs.
    if (standsAt(to, now) < 0 && standsAt(to, from) < 0 && rebase(to, from, now).lost) left = true;
    else now = lay(to, from, now).text;
  }
  return { text: now, left };
}

/** The notes as the page has them now, which says so each time it draws. `commands`: only for who can change them. */
export type Desk = { notes: State["notes"]; commands?: ReturnType<typeof useStatewire<State | undefined, Commands>>["commands"] };

/** Marks a change. */
export type OnChanged = (wrote: Wrote) => void;

/**
 * What changes the notes `desk` has, for Alto's assistant (offer.ts). `readings`: what each note said
 * as the model read it. Its change begins there, so what somebody else writes meanwhile stays.
 */
export function toolsOf(desk: () => Desk, readings: Readings, onChanged: OnChanged): OwnTool[] {
  const tool = tooling("Send less.");
  const commands = () => {
    const { commands } = desk();
    if (!commands) throw new Error("Only the file's owner and editors change its notes.");
    return commands;
  };
  const text = { type: "string", description: `All that the note says, as plain text, up to ${MAX_CHARS} characters. No Markdown.` };
  return [
    tool({
      name: "add",
      description: "Adds a note, for everyone on the file. Answers its id and rev.",
      inputSchema: { type: "object", properties: { text }, required: ["text"], additionalProperties: false },
      change: ({ text }: { text: string }) => ({ title: "Add a note", lines: [{ now: text }] }),
      act: async (sent: { text: string }, turn) => {
        // Known as the file keeps it, trimmed: a space more would pass for one somebody else took out.
        const text = sent.text.trim();
        const { id } = await commands().add(text, null, null, true);
        onChanged({ id, turn, to: text });
        return { id, rev: readings.give(id, text) };
      },
    }),
    tool({
      name: "change",
      description: "Changes what a note says, for everyone on the file. Answers its new rev.",
      inputSchema: { type: "object", properties: { id: { type: "integer" }, rev: { type: "string", description: "The note's rev, as you got it with what it says." }, text }, required: ["id", "rev", "text"], additionalProperties: false },
      // Asked about before most of a note goes. A smaller loss is the page's Undo to bring back, which is there only until the page is closed.
      change: ({ id, rev, text }: { id: number; rev: string; text: string }) => {
        // One that will be refused isn't asked about.
        if (!readings.has(id, rev)) return undefined;
        const was = desk().notes.find((note) => note.id === id)?.text;
        return { title: "Change a note", lines: [{ was, now: text }], loses: losing(was, text) };
      },
      act: async ({ id, rev, text: sent }: { id: number; rev: string; text: string }, turn) => {
        const text = sent.trim();
        const from = readings.of(id, rev);
        // A file still served by a build from before it answered with these says neither.
        const { was = from, now = text } = await commands().change(id, text, from);
        onChanged({ id, turn, from: was, to: now });
        return { id, rev: readings.give(id, text) };
      },
    }),
  ];
}
