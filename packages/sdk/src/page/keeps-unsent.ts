import { ask } from "./shell-ask.ts";

let told = false;
/**
 * Tells Alto's shell, once, that this app keeps here what a file of the person's doesn't have (alto:keeps-unsent): it then looks
 * at what the app keeps before they sign out, which it does for no other app. Said with the first change a page
 * keeps, not only once the line is gone. Said again with the next where the
 * shell didn't take it: one from before it knew, which signs out without that look, as it always did.
 */
export function tellKeepsUnsent(): void {
  if (told) return;
  told = true;
  ask("alto:keeps-unsent", {}).catch(() => void (told = false));
}
