// Whether a comment is being written somewhere on the page: until it is sent its words are only here, in its field
// (CommentField, comments.tsx) or, once its field went with the popup it was in, in `kept`. The field marks itself
// while sending it would change something: words in a new one, other words in one that is edited (the same words, or
// none, is a cancel). Dictate asks before the page starts again for the microphone (assistant/dictate.ts).
export const TALK_FIELD = "talk-field";
export const UNSENT = "data-unsent";
/** The words being written and what they began with, by CommentField's `keep`. The app takes out those whose comment or place is gone: nobody could reach them, and they would hold every restart. */
export const kept = new Map<string, { text: string; from: string }>();
export const commenting = (): boolean => !!document.querySelector(`.${TALK_FIELD}[${UNSENT}]`) || kept.size > 0;
