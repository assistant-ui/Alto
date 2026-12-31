// What Alto's assistant may use in Baseline (alto.experimental.assistant): the file's notes, read, and for who can change
// them added and changed through the page's own commands. It can't remove one: that is gone for everyone, so it stays the person's.
import { alto } from "@alto-os/sdk";
import { toolsOf, type Desk } from "./assistant";

/** The most of the notes that one answer has, in characters: from the top of the wall. */
const ROOM = 200_000;
/** What each tool that changes them is called there, where it stands among others' tools, and what it is said to do. */
const WRITES: Readonly<Record<string, { name: string; description: string }>> = {
  add: { name: "add_note", description: "Adds a note at the top of the wall, one for each thing. Everyone on the file has it at once, and there is no undo. Answers its id." },
  change: { name: "change_note", description: "Changes what a note says, by the id list_notes gave. Everyone on the file has it at once, and there is no undo. A note can't be removed here: the person does that, with the button on it." },
};

/** Offers it what `desk` has, until the function it answers is called. */
export function offerNotes(desk: () => Desk, canEdit: boolean): () => void {
  /** What it knows each note says: its change begins there, so what somebody else writes meanwhile stays. */
  const seen = new Map<number, string>();
  const unread = () => {
    throw new Error("Read the notes with list_notes first.");
  };
  return alto.experimental.assistant.offer({
    starters: canEdit ? ["What should I do first?", "Sum up my notes", "Write a packing list for a weekend"] : ["What should happen first?", "Sum up these notes"],
    tools: [
      {
        name: "list_notes",
        writes: "nothing" as const,
        description: "The notes on the wall as they are now, from the top down. Others may have the wall open too. Name a note by what it says, never by its id. Where picture is true it has one, which you can't see or change.",
        inputSchema: { type: "object", properties: {} },
        execute: () => {
          const { notes } = desk();
          let room = ROOM;
          const shown = [...notes].reverse().filter(({ text }) => (room -= text.length) >= 0);
          for (const { id, text } of shown) seen.set(id, text);
          return { notes: shown.map(({ id, text, picture }) => ({ id, text, ...(picture !== undefined && { picture: true }) })), ...(shown.length < notes.length && { left: `${notes.length - shown.length} more didn't fit here.` }), ...(!canEdit && { note: "The person can read these and not change them." }) };
        },
      },
      ...(canEdit ? toolsOf(desk, seen, unread, () => {}).map(({ name, inputSchema, execute }) => ({ ...WRITES[name]!, writes: "words" as const, inputSchema: inputSchema as Record<string, unknown>, execute })) : []),
    ],
  });
}
