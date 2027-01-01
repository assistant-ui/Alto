// The names under which an app keeps things in this browser: `kept`, `ownKept` and `beginning` write them, and Alto's erase
// page clears by them with no app open. Names alone, and nothing runs: the erase page has
// this in it. What is on people's devices is under them already, so they stay as they are.

/** Before every key of `kept`; from before the Alto rename. */
export const KEPT = "appos-kept:";
/** After that, before what is a person's alone (`ownKept`), with who they are next. */
export const OWN = "own ";
/** Whose it is while nobody is signed in: somebody of their own. */
export const NOBODY = `${OWN}nobody `;
/** Before the name of a database (IndexedDB) with nothing but copies of what a file has, each `{ at, from, … }`: gone as somebody signs out, and read again from the file. */
export const COPIES = "copies:";
/** Before what a page keeps until its file has it (`beginning`). */
export const UNSENT = "unsent:";
/** As long as that is kept when nobody opens the file: a page reads nothing older, and Alto names nothing older as unsaved. */
export const UNSENT_MS = 24 * 3600_000;
/**
 * After who a person is (OWN and they), before a file's LiveWorker and a place: the commands a page sent that its file hasn't
 * answered (packages/sdk/src/statewire/keep-unsent.ts), as `{ at, from, waits, value }`. `from`: signed-out.ts heldFrom. `waits`: how many of them, with the
 * refusals nobody has been told of yet. Kept as long as UNSENT_MS.
 */
export const UNSENT_COMMANDS = "unsent-commands:";
/**
 * Before a file's LiveWorker, in the names of the words an app keeps for a person until that file has them: all a page
 * typed (apps/shared/words-left.ts), and with the app before it what a field's file refused (apps/shared/use-unsaved.ts). Alto names the file before they sign out.
 */
export const WORDS_LEFT = "words-left:";
export const UNSAVED = ":unsaved:";
/** The same, of `file` alone. */
export const unsentKey = (file: string): string => `${UNSENT}${file}:`;
/** In the tab alone: all that was on `file`, a draft made without an account (`useBegun`). */
export const allKey = (file: string): string => `left:${file}`;
/** When somebody last signed out here (signed-out.ts), and after a colon and a draft's id when what its pages kept was cleared. Not a name of the shell's own storage: its page runs this too. */
export const SIGNED_OUT = "alto-cleared";
/** Where the pages of an app say that one is over. */
export const BEGUN_CHANNEL = "alto-begun";
