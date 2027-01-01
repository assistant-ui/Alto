/**
 * Why a sandbox origin answered alto:empty instead of its app, said where each answer is made:
 *   none        nothing is stored there, or its service worker isn't running yet (the empty page); or the browser came back to
 *               the boot page, where the app was (that page)
 *   missing     the app was put in, and its files are gone from the cache (the service worker)
 *   unverified  what is stored didn't check out, or may no longer open unchecked (the service worker)
 *   other-build it holds another build, or other keys, than the quick open asked for (the service worker)
 *   unreadable  its storage threw, or the quick open's address made no sense (the service worker)
 *   parent      its page couldn't tell that the page framing it may (the script in the app's page; every quick open in Firefox)
 */
export const EMPTY_REASONS = ["none", "missing", "unverified", "other-build", "unreadable", "parent"] as const;
export type EmptyReason = (typeof EMPTY_REASONS)[number];
export interface EmptyMessage {
  type: "alto:empty";
  reason: EmptyReason;
}
/** A sandbox from before the reasons sends none: "unknown", as is anything else. */
export const emptyReason = (reason: unknown): EmptyReason | "unknown" => EMPTY_REASONS.find((r) => r === reason) ?? "unknown";
