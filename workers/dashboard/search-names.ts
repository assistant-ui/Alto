// What people type for our apps beside their names, which Alto's search and the App Store's find them by.
import { newApp, oldApp } from "./app-moves.ts";

/** By app folder. */
const ALSO: Readonly<Record<string, string>> = {
  canvas: "draw, drawing, whiteboard, sketch, sticky notes",
  codestorage: "CodeStorage", // Forge since Dec 22, 2026. Take it out once nobody looks for it any more.
  stickies: "sticky notes",
};

/** What search matches for the app `did`: its name, then what else it is looked for by on a line of its own. */
export function searchName(name: string, did: string | undefined): string {
  const app = did && (newApp(did) ?? oldApp(did));
  const also = app && Object.hasOwn(ALSO, app) ? ALSO[app] : undefined;
  return also ? `${name}\n${also}` : name;
}
