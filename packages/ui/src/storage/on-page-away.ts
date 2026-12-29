/** A phone may end a hidden page without pagehide. Some editors have a separate last write when the page actually leaves. `first`: before what sends or keeps the page's changes hears it, as a field gives its words to that. */
export function onPageAway(save: () => void, leave = save, first = false): () => void {
  const hidden = () => {
    if (document.visibilityState === "hidden") save();
  };
  const pagehide = () => leave();
  document.addEventListener("visibilitychange", hidden, first);
  window.addEventListener("pagehide", pagehide, first);
  return () => {
    document.removeEventListener("visibilitychange", hidden, first);
    window.removeEventListener("pagehide", pagehide, first);
  };
}
