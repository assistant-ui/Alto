// The names under which an app keeps things in this browser: kept.ts, own-kept.ts and begun.ts write them, and Alto's erase
// page (workers/sandbox/src/erase-page.ts) clears by them with no app open. Names alone, and nothing runs: the erase page has
// this in it. What is on people's devices is under them already, so they stay as they are.

/** Before every key of kept.ts; from before the Alto rename. */
export const KEPT = "appos-kept:";
/** After that, before what is a person's alone (own-kept.ts), with who they are next. */
export const OWN = "own ";
/** Whose it is while nobody is signed in: somebody of their own. */
export const NOBODY = `${OWN}nobody `;
/** Before the name of a database (IndexedDB) with nothing but copies of what a file has, each `{ at, … }`: gone as somebody signs out, and read again from the file. */
export const COPIES = "copies:";
/** Before what a page keeps until its file has it (begun.ts). */
export const UNSENT = "unsent:";
/** The same, of `file` alone. */
export const unsentKey = (file: string): string => `${UNSENT}${file}:`;
/** Where the pages of an app say that one is over. */
export const BEGUN_CHANNEL = "alto-begun";
