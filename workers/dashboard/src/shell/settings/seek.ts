/**
 * Brings a setting into view in `pane`, by the name panes.ts has it under, which its row or heading carries as
 * `data-setting` (the kit's SettingsRow by itself): the words it shows may be translated. What it returns stops looking.
 */
export function seekIn(pane: Element, name: string): (() => void) | undefined {
  const look = () => {
    const at = pane.querySelector(`[data-setting="${CSS.escape(name)}"]`);
    // Its middle, not its edge: a browser that translates the page makes the words over it longer a moment later.
    at?.scrollIntoView({ block: "center", inline: "nearest" });
    return at;
  };
  if (look()) return;
  // A pane may fill in after it shows (what the account holds): the setting is looked for as it does, for a few seconds.
  const watch = new MutationObserver(() => look() && watch.disconnect());
  watch.observe(pane, { childList: true, subtree: true });
  const stop = setTimeout(() => watch.disconnect(), 3000);
  return () => {
    watch.disconnect();
    clearTimeout(stop);
  };
}
