// What people type for our apps beside their names, which Alto's search and the App Store's find them by.
import { newApp, oldApp } from "./app-moves.ts";

/** By app folder. */
const ALSO: Readonly<Record<string, string>> = {
  canvas: "draw, drawing, whiteboard, sketch, sticky notes",
  codestorage: "CodeStorage", // Forge since Dec 22, 2026. Take it out once nobody looks for it any more.
  stickies: "sticky notes",
};

/** What else the app `did` is looked for by. */
export function otherWords(did: string | undefined): string | undefined {
  const app = did && (newApp(did) ?? oldApp(did));
  return app && Object.hasOwn(ALSO, app) ? ALSO[app] : undefined;
}
