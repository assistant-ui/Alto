// What the page saw of a note, for a Remove or a picture that arrives after somebody else changed it (alto-ui/as-seen).
// The page foresees with it, and the host decides with it.
import { asSeen, markOf } from "alto-ui/as-seen";

/** Its words, and when its picture was put there, null for none. */
export type Saw = { text: string; picture?: number | null };
type Shown = { text: string; picture?: number };

/** Whether its picture is still the one that was seen. */
export const samePicture = (note: Shown, saw?: Partial<Saw>): boolean => saw?.picture === undefined || (note.picture ?? null) === saw.picture;
/** Whether the note is still as it was seen. */
export const sameNote = (note: Shown, saw?: Partial<Saw>): boolean => asSeen(note.text, saw?.text) && samePicture(note, saw);
/** What an agent names it by: another once its words or its picture are. */
export const revOf = (note: Shown): string => markOf([note.text, note.picture ?? null]);
