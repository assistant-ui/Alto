// While a signed-out page asks who signed in, its drafts stay where they are. Ask Alto follows the question too,
// even when the answer is nobody again. Calling every app's Follow.known then would join the same drafts twice.
export const signIn: { pending: boolean; started?: () => void; stillNobody?: () => void } = { pending: false };
