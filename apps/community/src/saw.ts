// What this page names with a change, for one that arrives after somebody else changed the same thing (community.ts Saw):
// the file leaves theirs, and says so.
import type { Saw, State } from "../shared/community";

const page = crypto.randomUUID();
/** The file's count of changes as this page has it, and how far the file's clock is ahead of this one's. */
let v: number | undefined;
let ahead = 0;
/** The messages this page sent, the last ones: it may name none newer than its own before their answer. */
const own: string[] = [];

/** The state as it is drawn. */
export const drawn = (state: State) => void (v = state.v);
/** The file's clock said `now`, asked for at `asked`. A file from before it says nothing. */
export const clock = (now: number | undefined, asked: number) => void (now !== undefined && (ahead = now - (asked + Date.now()) / 2));
export const sent = (id: string) => void (own.push(id), own.splice(0, own.length - 200));

/** Now, by the file's clock. */
export const now = () => Date.now() + ahead;

/** What the page has now, for a dialog to keep from when it opened. */
export const version = () => v;
/** For a change to what the page showed at `at`: now, or as its dialog opened. */
export const saw = (at = v): Saw => ({ page, ...(at !== undefined && { v: at }) });
/** For a delete: `n`, the newest message in what goes. `anyway`: it was held back once, and newer words don't hold it again. */
export const sawAll = (n: number, anyway: boolean): Saw => ({ ...saw(), n, own, ...(!anyway && { at: now() }) });
