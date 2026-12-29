// Names our apps had before a rename: Alto's search and the App Store's still find an app by the old one.
import { newApp, oldApp } from "./app-moves.ts";

/** By app folder. Take one out once nobody looks for it any more. */
const FORMER: Readonly<Record<string, string>> = {
  codestorage: "CodeStorage", // Forge since Dec 22, 2026
};

/** What search matches for the app `did`: its name, then on a line of its own the one it had before. */
export function searchName(name: string, did: string | undefined): string {
  const app = did && (newApp(did) ?? oldApp(did));
  const former = app && Object.hasOwn(FORMER, app) ? FORMER[app] : undefined;
  return former ? `${name}\n${former}` : name;
}
