// Which origin framed this page, for the SDK and for apps that post to their parent themselves (Riff's and Code's
// embeds): one rule, so no copy misses a part of it.

/**
 * What parentOrigin says when Alto served this page with its agent (workers/sandbox/src/inject.ts) and the agent didn't
 * name a parent: it didn't run (a policy or browser that refused it), so nobody checked the page that frames this one.
 * No message's origin is this, and a message posted to it reaches no window.
 */
export const NO_CHECKED_PARENT = "alto:unchecked";

/**
 * The parent's origin: the one Alto's sandbox checked (workers/sandbox/src/inject.ts names it), never whichever page
 * frames this one now. On a page Alto served (its agent's script element is in it) and the agent named none, a parent
 * on this page's own origin (the app's own frame, where the agent stands aside), else NO_CHECKED_PARENT: the page
 * framing it is never taken for the shell. Elsewhere (a dev server, a site serving the app itself), what the browser
 * says framed it (ancestorOrigins, which Firefox has since 148), else the referrer. Undefined at the top, and where
 * Firefox hides the parent: it says "null" for a frame with no-referrer.
 */
export function parentOrigin(): string | undefined {
  if (window.parent === window) return undefined;
  const checked = (window as unknown as Record<string, unknown>)["alto:parent"];
  if (typeof checked === "string") return checked;
  if (typeof document !== "undefined" && document.querySelector("script[data-alto-agent]")) {
    try {
      if (window.parent.location.origin === location.origin) return location.origin;
    } catch {
      // Another origin's frame.
    }
    return NO_CHECKED_PARENT;
  }
  try {
    const a = location.ancestorOrigins?.[0];
    // Hidden: the referrer is no parent either. After a link inside the app it is the app's own page.
    if (a === "null") return undefined;
    if (a) return a;
  } catch {
    /* not supported */
  }
  try {
    return document.referrer ? new URL(document.referrer).origin : undefined;
  } catch {
    return undefined;
  }
}
