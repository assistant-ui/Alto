/** Somebody's answer to an invite as it goes before another of theirs to the same one, on another of their accounts: a yes before none, none before a no. */
const ANSWERS = ["accepted", "tentative", "none", "declined", undefined];
export const answerRank = (e: { response?: string }) => ANSWERS.indexOf(e.response);
