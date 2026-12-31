// What Alto's assistant may use in Baseline (alto.experimental.assistant): the file's notes, read, and for who can change
// them added and changed through the page's own commands. Alto asks before most of a note goes, or when many
// words go bit by bit, and Undo on the page takes the last answer back. It can't remove one: that is gone for everyone, so it stays the person's.
import { alto } from "@alto-os/sdk";
import { offering } from "alto-ui/gone";
import { offerUndone } from "alto-ui/undone";
import { Readings, toolsOf, type Desk, type NotesAssistant } from "./assistant";

/** The most of the notes that one answer has, in characters: from the top of the wall. */
const ROOM = 200_000;
/** What each tool that changes them is called there, where it stands among others' tools, and what it is said to do. */
const WRITES: Readonly<Record<string, { name: string; description: string }>> = {
  add: { name: "add_note", description: "Adds a note at the top of the wall, one for each thing. A list, or anything else they ask you to write, goes on the wall by this. Everyone on the file has it at once. The person sees it marked, and can undo it there. Answers its id and rev." },
  change: { name: "change_note", description: "Changes what a note says, by the id and rev list_notes gave. Everyone on the file has it at once. The person sees it marked, and can undo what your last answer did. Alto asks them before most of a note goes, or when many words go bit by bit. A note can't be removed here: the person does that, with the button on it." },
};

/** Offers it what `desk` has, until `stop`. `onChanged`: as in NotesAssistant. */
export function offerNotes(desk: () => Desk, canEdit: boolean, onChanged: NonNullable<NotesAssistant["onChanged"]>) {
  const readings = new Readings();
  const offered = offering();
  return offerUndone((what) => alto.experimental.assistant.offer(what), ({ wrote, read }) => ({
    starters: canEdit ? ["What should I do first?", "Sum up my notes", "Write a packing list for a weekend"] : ["What should happen first?", "Sum up these notes"],
    tools: [
      {
        name: "list_notes",
        writes: "nothing" as const,
        description: "The notes on the wall as they are now, from the top down. Others may have the wall open too. Name a note by what it says, never by its id. Where picture is true it has one, which you can't see or change. undone: the person pressed Undo since you last read them, so what you wrote may be gone.",
        inputSchema: { type: "object", properties: {} },
        execute: () => {
          const { notes } = desk();
          let room = ROOM;
          const shown = [...notes].reverse().filter(({ text }) => (room -= text.length) >= 0);
          return { notes: shown.map(({ id, text, picture }) => ({ id, text, rev: readings.give(id, text), ...(picture !== undefined && { picture: true }) })), ...(shown.length < notes.length && { left: `${notes.length - shown.length} more didn't fit here.` }), ...(read() && { undone: true }), ...(!canEdit && { note: "The person can read these and not change them." }) };
        },
      },
      ...(canEdit ? toolsOf(desk, readings, () => {}, undefined, (...made) => (wrote(), onChanged(...made))).map((tool) => ({ ...WRITES[tool.name]!, writes: "words" as const, ...offered(tool) })) : []),
    ],
  }));
}
