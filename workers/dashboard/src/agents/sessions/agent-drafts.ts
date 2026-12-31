// The words a person typed to a session's agent, or to a new one on a host, and hasn't sent (use-kept.ts). They say no time, so a
// sign-out clears them in the moment it is pressed (account/sign-in/sign-out.ts): what is there later was written since.
export const DRAFT = "alto-agent-draft ";
/** Forgets everybody's, but for `but`'s. */
export function forgetDrafts(but: readonly string[] = []): void {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(DRAFT) && !but.some((user) => key.startsWith(`${DRAFT}${user} `))) localStorage.removeItem(key);
  } catch {
    // Nothing was kept.
  }
}
