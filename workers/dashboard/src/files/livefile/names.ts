import type { AppSummary } from "../../apps/records/model";
import { fileName } from "../../lib/shown-name";
import type { LiveFile } from "./records";

/** The title to show: the live file's own (fileName), else the app's name. */
export function liveFileTitle(g: Pick<LiveFile, "title">, app: Pick<AppSummary, "name"> | undefined): string {
  return fileName(g.title) ?? (app?.name || "Untitled");
}

/** On this device alone: no host's, no workspace, and not shared by link. */
const onDevice = (g: LiveFile) => !g.actor && !g.actors && !g.live;

/**
 * Whether live file `g` of `app` is the app itself, and no file of the person's: its home file, or what an app with no
 * file type (alto.extension) runs in here. Such an app may still keep files (Riff's recordings), so with more than one
 * on this device, each is a file. `all`: this device's live files. The sidebar's Recents and the tabs tell them so.
 */
export const isAppItself = (app: Pick<AppSummary, "extension">, g: LiveFile, all: LiveFile[]): boolean =>
  !!g.home || (!app.extension && onDevice(g) && !all.some((o) => o.app === g.app && o.id !== g.id && onDevice(o)));
