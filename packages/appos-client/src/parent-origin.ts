// Which origin framed this page, for the SDK and for apps that post to their parent themselves (Riff's and Code's
// embeds): one rule, so no copy misses a part of it.

/**
 * The parent's origin: the one appOS's sandbox checked (workers/sandbox/src/inject.ts names it), never whichever page
 * frames this one now; else what the browser says framed it (ancestorOrigins; Firefox has none), else the referrer.
 * Undefined at the top.
 */
export function parentOrigin(): string | undefined {
  if (window.parent === window) return undefined;
  const checked = (window as unknown as Record<string, unknown>)["appos:parent"];
  if (typeof checked === "string") return checked;
  try {
    const a = location.ancestorOrigins?.[0];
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
