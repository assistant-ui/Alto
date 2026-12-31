// Text shortened on purpose, to be shown: a title, a name, the start of something long. Words somebody is to keep are never cut (alto-ui/too-long).

/** Up to `max` UTF-16 code units of `text`, keeping whitespace and leaving a surrogate pair whole. */
export const cutUntrimmed = (text: string, max: number): string => text.slice(0, max).replace(/[\ud800-\udbff]$/, "");

/** The same cut, with whitespace trimmed from both ends. */
export const cut = (text: string, max: number): string => cutUntrimmed(text, max).trim();
