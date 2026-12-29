/** The element in a pane that shows a setting: the first whose own text is its name. */
function showing(pane: Element, name: string): Element | undefined {
  const walk = document.createTreeWalker(pane, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.nodeValue?.trim() === name) return n.parentElement ?? undefined;
}

/** Brings a setting into view in `pane`, by the name it shows it under. What it returns stops looking. */
export function seekIn(pane: Element, name: string): (() => void) | undefined {
  const look = () => {
    const at = showing(pane, name);
    at?.scrollIntoView({ block: "nearest", inline: "nearest" });
    return at;
  };
  if (look()) return;
  // A pane may fill in after it shows (what the account holds): the setting is looked for as it does, for a few seconds.
  const watch = new MutationObserver(() => look() && watch.disconnect());
  watch.observe(pane, { childList: true, subtree: true, characterData: true });
  const stop = setTimeout(() => watch.disconnect(), 3000);
  return () => {
    watch.disconnect();
    clearTimeout(stop);
  };
}
