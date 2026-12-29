/**
 * Why a sandbox origin answered alto:empty instead of its app (workers/sandbox), said where each answer is made:
 *   none        nothing is stored there, or its service worker isn't running yet (empty.ts)
 *   missing     the app was put in, and its files are gone from the cache (sw.ts)
 *   unverified  what is stored didn't check out, or may no longer open unchecked (sw.ts)
 *   other-build it holds another build, or other keys, than the quick open asked for (sw.ts)
 *   unreadable  its storage threw, or the quick open's address made no sense (sw.ts)
 *   parent      its page couldn't tell that the page framing it may (inject.ts; every quick open in Firefox)
 */
export const EMPTY_REASONS = ["none", "missing", "unverified", "other-build", "unreadable", "parent"] as const;
export type EmptyReason = (typeof EMPTY_REASONS)[number];
export interface EmptyMessage {
  type: "alto:empty";
  reason: EmptyReason;
}
/** A sandbox from before the reasons sends none: "unknown", as is anything else. */
export const emptyReason = (reason: unknown): EmptyReason | "unknown" => EMPTY_REASONS.find((r) => r === reason) ?? "unknown";
