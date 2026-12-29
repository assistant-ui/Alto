// Unicode's direction marks draw nothing, and make the text after them read in another order than it is: a line of code
// that does something else than it seems to ("Trojan Source"), `report[U+202E]gnp.exe` that reads as reportexe.png. A
// page that shows code or names somebody else wrote shows the marks instead.
const MARK = /[\u202a-\u202e\u2066-\u2069]/;
const MARKS = new RegExp(MARK, "g");

export const hasMarks = (text: string): boolean => MARK.test(text);

/** `text` to be shown, each mark as [U+202E], which reorders nothing. HTML may be passed too: a mark is only ever in its text or a value. */
export const showMarks = (text: string): string => (hasMarks(text) ? text.replace(MARKS, (m) => `[U+${m.charCodeAt(0).toString(16).toUpperCase()}]`) : text);

/** Said above a text shown so. */
export const MARKS_NOTE = "This has hidden characters that change the order it reads in. They are shown as [U+202E] and the like.";
