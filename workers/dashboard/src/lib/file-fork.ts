// appos.files.fork(key, { into }) for the Files app (files-app.ts): which copies of a file the shell offers and makes.
// A duplicate stays with the file's app. A copy into another app goes only to an installed fork of the file's app, and
// only once appOS itself asked the file's owner, naming that app: the Files app only asks.
import type { Heritage } from "./swbn/manifest";

/** What this needs of an installed app. */
export interface ForkApp {
  id: string;
  bundleId: string;
  name: string;
  heritage?: Heritage[];
}

/** What this needs of a listed file. */
export interface ForkFile {
  title: string;
  /** "device", "cloud" or a host's name. */
  host: string;
  liveWorker?: string;
  role?: string;
  workspace?: unknown;
  install?: unknown;
  app: Pick<ForkApp, "id" | "bundleId">;
}

/** Whether a copy of the file can be made at all: a file on the appOS cloud that the user owns, of an app on this device. */
export const mayFork = (f: ForkFile): boolean => f.host === "cloud" && !!f.liveWorker && f.role === "owner" && !f.workspace && !f.install;

/**
 * The installed forks of an app: the apps whose signed heritage names it last. Heritage is anyone's to write, so this
 * only finds what to offer; the owner's yes in appOS's own prompt is what lets a file go there.
 */
export function forksOf<T extends Pick<ForkApp, "bundleId" | "heritage">>(app: Pick<ForkApp, "bundleId">, apps: Iterable<T>): T[] {
  return [...apps].filter((a) => a.bundleId !== app.bundleId && a.heritage?.at(-1)?.did === app.bundleId);
}

/** What a fork call does, or why it is refused: the file's LiveWorker, and the fork it goes into (absent: a duplicate). */
export function forkPlan<T extends ForkApp>(f: ForkFile, apps: Iterable<T>, into: unknown): { liveWorker: string; into?: T } | { error: string; message: string } {
  if (f.host !== "cloud" || !f.liveWorker || f.workspace || f.install) return { error: "unsupported", message: "Only files in the appOS cloud can be forked yet." };
  if (f.role !== "owner") return { error: "forbidden", message: `Only its owner can fork ${f.title}.` };
  if (into === undefined) return { liveWorker: f.liveWorker };
  const fork = forksOf(f.app, apps).find((a) => a.bundleId === into);
  if (!fork) return { error: "not-a-fork", message: "A file can be forked only into a fork of its app that is on this device." };
  return { liveWorker: f.liveWorker, into: fork };
}
