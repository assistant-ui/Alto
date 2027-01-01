/** Which of a person's answers to one meeting stands for them, where several of their accounts are invited: any they gave before none, a yes before a no. */
const ANSWERS = ["accepted", "tentative", "declined", "none", undefined];
export const answerRank = (e: { response?: string }) => ANSWERS.indexOf(e.response);
