// An app whose files can start from templates (the manifest's alto.templates), for its page. A template's `path` is
// "/?template=<its name>". Alto opens it twice: on a card of the app's start page, inside another page and with no file, where
// the app only shows the template; and as the address of the new file it was picked for, which the app fills in. Pages and
// Canvas do so.
import { alto } from "@alto-os/sdk";
import { useEffect } from "react";
import { shownInside } from "./here";

/** The name of the template the address asks for. */
const asked = () => new URLSearchParams(location.search).get("template") ?? undefined;

/** On a card of the start page, the template it is to show: what `find` has under its name. Asked before the app opens a file; undefined anywhere else. */
export async function templateOnCard<T>(find: (name: string) => T | undefined): Promise<T | undefined> {
  const name = asked();
  // Whether the page is only shown is known once Alto has said which file it is.
  if (name === undefined || (await alto.liveFile().catch(() => undefined)) || !shownInside()) return undefined;
  return find(name);
}

/**
 * Calls `fill` with the name of the template a new file was opened for, once the file is `ready`: it is here and the person
 * may change it. `fill` leaves alone a file with something in it. The address forgets the template first, so a file emptied
 * later isn't filled again as it reloads.
 */
export function useTemplateAsked(ready: boolean, fill: (name: string) => void): void {
  // After each draw, so `fill` is always the newest.
  useEffect(() => {
    const look = () => {
      const name = ready ? asked() : undefined;
      if (name === undefined) return;
      history.replaceState(history.state, "", location.pathname);
      fill(name);
    };
    look();
    // Alto may go to the address in a page that is open already.
    addEventListener("popstate", look);
    return () => removeEventListener("popstate", look);
  });
}
