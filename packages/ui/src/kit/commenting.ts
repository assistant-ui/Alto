// Whether a comment is being written somewhere on the page: until it is sent its words are only here, in its field
// (CommentField, comments.tsx) or, once a reply's field went with its thread's popup, in `kept`. The field marks itself
// while sending it would change something: words in a new one, other words in one that is edited (the same words, or
// none, is a cancel). Dictate asks before the page starts again for the microphone (assistant/dictate.ts).
export const TALK_FIELD = "talk-field";
export const UNSENT = "data-unsent";
/** The replies being written, by CommentThread's `keep`. The app takes out one whose thread is gone: nobody could reach it, and it would hold every restart. */
export const kept = new Map<string, string>();
export const commenting = (): boolean => !!document.querySelector(`.${TALK_FIELD}[${UNSENT}]`) || [...kept.values()].some((text) => text.trim());
