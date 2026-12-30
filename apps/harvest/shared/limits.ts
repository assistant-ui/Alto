// How long a mark's words may be: the page checks before sending, and the backend again. It imports nothing, so the page takes it too.

/** An agent's note on its mark, and its links (a PR, a card): short, so a list's answer has room for text. */
export const NOTE_CHARS = 500;
export const LINK_CHARS = 200;
/** A note's length: its JSON's, so an escaped note can't crowd a list's answer either. */
export const noteLength = (note: string) => JSON.stringify(note).length - 2;
