// The drafts made in this browser without an account that a person said "not now" about (files/drafts/guest-drafts.tsx): they
// aren't asked about them again. Each person's own answer: another who signs in here, maybe whoever made them, is asked
// too. It goes with their sign-out (account/sign-in/sign-out.ts signOut).

export const LEFT_DRAFTS = "alto:drafts-left";
const read = (): Record<string, string[]> => {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(LEFT_DRAFTS) ?? "{}");
    return kept && typeof kept === "object" && !Array.isArray(kept) ? (kept as Record<string, string[]>) : {};
  } catch {
    return {};
  }
};
const write = (all: Record<string, string[]>) => {
  try {
    if (Object.keys(all).length) localStorage.setItem(LEFT_DRAFTS, JSON.stringify(all));
    else localStorage.removeItem(LEFT_DRAFTS);
  } catch {
    // Storage blocked: asked again at the next page.
  }
};
export const leftDrafts = (user: string): string[] => read()[user] ?? [];
export const leaveDrafts = (user: string, ids: readonly string[]): void => write({ ...read(), [user]: [...leftDrafts(user), ...ids].slice(-20) });
export function forgetLeftDrafts(user: string): void {
  const { [user]: _, ...others } = read();
  write(others);
}
