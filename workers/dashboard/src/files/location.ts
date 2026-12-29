import { CLOUD } from "../lib/live-workers/model";
import type { HomeFile } from "./listing/entries";

/** Where a file lives, for Home: "device", "cloud" or a host's name. */
export type FileHost = string;
export const DEVICE = "device";

export const hostLabel = (host: FileHost) => (host === DEVICE ? "This device" : host === CLOUD ? "Alto cloud" : host);
/** The same inside a sentence: "on this device", "on the Alto cloud". */
export const hostInSentence = (host: FileHost) => (host === DEVICE ? "this device" : host === CLOUD ? "the Alto cloud" : host);

/** Where a file is stored, in words: its host, and how it is shared. */
export function fileLocation(f: Pick<HomeFile, "host" | "role" | "liveFile" | "workspace" | "draft">): string {
  if (f.workspace) return `Workspace on ${hostLabel(DEVICE).toLowerCase()} · ${f.workspace.length} files`;
  if (f.liveFile?.live) return `${hostLabel(CLOUD)} · shared by link`;
  if (f.draft) return `${hostLabel(f.host)} · draft`;
  if (f.role && f.role !== "owner") return `${hostLabel(f.host)} · shared with you`;
  return hostLabel(f.host);
}
