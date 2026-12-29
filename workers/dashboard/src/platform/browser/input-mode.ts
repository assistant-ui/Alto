// Whether the person is on touch or the keyboard, as <html data-input="touch"> (the dialogs' utilities read it): a dialog's first button
// gets focus as it opens, and iOS shows that as :focus-visible, a ring on Cancel the person never tabbed to. Touch hides
// those rings; a key press shows them again. A tap inside an app's frame never reaches this page, so a phone (coarse
// pointer) starts on touch.

export function watchInputMode() {
  const root = document.documentElement;
  const set = (touch: boolean) => {
    if (touch) root.dataset.input = "touch";
    else delete root.dataset.input;
  };
  set(matchMedia("(pointer: coarse)").matches);
  window.addEventListener("pointerdown", (e) => set(e.pointerType !== "mouse"), true);
  window.addEventListener("keydown", (e) => !e.metaKey && !e.ctrlKey && !e.altKey && set(false), true);
}
