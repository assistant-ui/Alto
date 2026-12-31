// What Alto's assistant may use in Baseline (alto.experimental.assistant): the file's notes, read, and for who can change
// them added and changed through the page's own commands. It can't remove one: that is gone for everyone, so it stays the person's.
import { alto } from "@alto-os/sdk";
import { tooling } from "alto-ui/assistant";
import type { useStatewire } from "statewire";
import type { Commands, State } from "../backend/src/host";

/** The notes as the page has them now, which says so each time it draws. `commands`: only for who can change them. */
export type Desk = { notes: State["notes"]; commands?: ReturnType<typeof useStatewire<State | undefined, Commands>>["commands"] };

/** The most of the notes that one answer has, in characters: from the top of the wall. */
const ROOM = 200_000;
const TEXT = { type: "string", description: "All that the note says, as plain text, up to 2000 characters. No Markdown." };

/** Offers it what `desk` has, until the function it answers is called. */
export function offerNotes(desk: () => Desk, canEdit: boolean): () => void {
  /** What it knows each note says: its change begins there, so what somebody else writes meanwhile stays. */
  const seen = new Map<number, string>();
  const commands = () => {
    const { commands } = desk();
    if (!commands) throw new Error("Only the file's owner and editors change its notes.");
    return commands;
  };
  const tool = tooling(() => {}, "Send less.");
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
      ...(canEdit
        ? [
            {
              writes: "words" as const,
              description: "Adds a note at the top of the wall, one for each thing. Everyone on the file has it at once, and there is no undo. Answers its id.",
              ...tool({
                name: "add_note",
                inputSchema: { type: "object", properties: { text: TEXT }, required: ["text"], additionalProperties: false },
                // Known as the file keeps it, trimmed: a space more would pass for one somebody else took out.
                act: async (sent: { text: string }) => {
                  const text = sent.text.trim();
                  const { id } = await commands().add(text, null, null, true);
                  seen.set(id, text);
                  return { said: "Added a note", answer: { id } };
                },
              }),
            },
            {
              writes: "words" as const,
              description: "Changes what a note says, by the id list_notes gave. Everyone on the file has it at once, and there is no undo. A note can't be removed here: the person does that, with the button on it.",
              ...tool({
                name: "change_note",
                inputSchema: { type: "object", properties: { id: { type: "integer" }, text: TEXT }, required: ["id", "text"], additionalProperties: false },
                act: async ({ id, text: sent }: { id: number; text: string }) => {
                  const text = sent.trim();
                  if (!seen.has(id)) throw new Error("Read the notes with list_notes first.");
                  await commands().change(id, text, seen.get(id));
                  seen.set(id, text);
                  return { said: "Changed a note", answer: { id } };
                },
              }),
            },
          ]
        : []),
    ],
  });
}
