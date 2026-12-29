// A key press that does what one of the shell's buttons does, in the form its tip shows it (components/tooltip.tsx
// `shortcut`): "mod+[" is ⌘[ on a Mac and Ctrl+[ elsewhere, and of several with a space between, any. Not over a dialog. Only keys
// the shell's own page gets: one pressed in an app's frame is the app's.
import { useEffect } from "react";
import { matchesShortcut } from "@ui-sdk/core";

/** `run`: undefined while there is nothing to do, and the key is then the browser's. */
export function useShortcut(shortcut: string, run: (() => void) | undefined) {
  useEffect(() => {
    if (!run) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !matchesShortcut(e, shortcut) || document.querySelector("dialog:modal")) return;
      e.preventDefault();
      if (!e.repeat) run();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });
}
