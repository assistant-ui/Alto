/**
 * Calls `act` with the link a click (or a middle click) follows, or the form a submit event sends, where the event ends,
 * unless the app prevented it: the app has the last word. One it stops on its way up still follows the link, so this
 * listens at each element up from it, last. Called as the event comes, before the app's own listeners. Three get past it:
 * one stopped on its way down, one stopped with stopImmediatePropagation, and one in a closed shadow root.
 *
 * Both of the page's scripts that take links use it (inject.ts, downloads.ts), each with its own rule for which. Kept
 * free of imports, as they are: it is stringified.
 */
export function atLinkClick(e: MouseEvent | SubmitEvent, act: (link: Element) => void) {
  if ("button" in e && e.button > 1) return;
  const path = e.composedPath();
  const link = e.type === "submit" ? (path[0] as Element) : path.find((n): n is Element => n instanceof Element && /^(a|area)$/.test(n.localName) && (n.hasAttribute("href") || n.hasAttributeNS("http://www.w3.org/1999/xlink", "href")));
  // In text being edited the browser follows no link.
  if (!link || (link as HTMLElement).isContentEditable) return;
  const listening = new AbortController();
  const last = (at: Event) => {
    if (at === e && !e.defaultPrevented && (e.cancelBubble || e.currentTarget === path[path.length - 1])) act(link);
  };
  for (const step of path) step.addEventListener(e.type, last, { signal: listening.signal });
  setTimeout(() => listening.abort());
}
