// A frame went to its app's newer page (build-moves.ts, apps/updates/release-app-tabs.ts) with the person's caret or an open menu
// in it, after they hadn't touched it for a while. Whether the new page gets the keyboard: the table in
// runtime/sandbox/frame-focus.ts. One without a caret would take the rest of their words for its shortcuts, so whoever shows the
// frame says why until they press in it.

import { frameNotice } from "../../components/looks";

/** What is said then. */
export const placeGoneText = (name: string) => `${name} was updated. Click where you want to go on.`;

/**
 * From then on, until the answer is called: `back` hears the person press in `frame`, and the plain letters that come to
 * the shell's own page instead go nowhere, as its keys aren't meant either (D: the other theme). `shown`: they see it.
 */
export function whilePlaceGone(frame: () => HTMLIFrameElement | null | undefined, shown: () => boolean, back: () => void): () => void {
  const pressed = (e: MessageEvent) => e.source && e.source === frame()?.contentWindow && (e.data as { type?: unknown } | null)?.type === "alto:pressed" && back();
  const typed = (e: KeyboardEvent) => {
    if (!shown() || e.target !== document.body || e.key?.length !== 1 || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  window.addEventListener("message", pressed);
  window.addEventListener("keydown", typed, true);
  return () => {
    window.removeEventListener("message", pressed);
    window.removeEventListener("keydown", typed, true);
  };
}

/** The same for a page another app shows in `box` (embeds.ts), where no component is: `gone` says it in the box, `end` goes with the page. */
export function placeGoneIn(box: HTMLElement): { gone(name: string): void; end(): void } {
  let back: (() => void) | undefined;
  return {
    gone(name) {
      if (back) return;
      const line = document.createElement("div");
      line.setAttribute("role", "status");
      line.dataset.placeGone = "";
      line.className = `${frameNotice} top-2! pr-3.5! pointer-events-none`;
      line.textContent = placeGoneText(name);
      box.append(line);
      const stop = whilePlaceGone(() => box.querySelector("iframe"), () => box.parentElement?.checkVisibility?.({ visibilityProperty: true }) !== false, () => back?.());
      back = () => {
        back = undefined;
        stop();
        line.remove();
      };
    },
    end: () => back?.(),
  };
}
