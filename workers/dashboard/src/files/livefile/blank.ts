// A blank: what an app that keeps its files on hosts alone (keepsFilesOnHosts) runs on in a tab until the person picks or makes
// a file there, as one opened by the app's address does (pages/share-open.tsx). It holds nothing. The file takes its place, in
// its tab and among the files here (layout.tsx, on FILL_BLANK; drop-blank.ts).
import { keepsFilesOnHosts } from "../picker/picker";
import type { InstalledApp } from "../../apps/records/model";
import type { LiveFile } from "./records";

/** On this device, and nowhere else: neither on a host, nor shared by link, nor begun in its page. */
export const alone = (g: LiveFile) => g.kind === "local" && !g.actor && !g.actors && !g.live && !g.unmade;

/** Never one of an app that moves files in (alto.movesIn): what was made in it before may still be on this device. */
export const isBlank = (app: InstalledApp, g: LiveFile): boolean => alone(g) && !app.movesIn && keepsFilesOnHosts(app);

/** Nobody put anything on it since it began in its page (LiveFile.unmade), nor gave it a name. */
export const untouched = (g: LiveFile) => g.unmade === "untouched" && !g.named;
