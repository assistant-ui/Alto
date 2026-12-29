// alto.files.fork(key, { into }) for the Files app (files/library.ts): which copies of a file the shell offers and makes.
// A duplicate stays with the file's app. A copy into another app goes only to a fork of the file's app that the person
// made on this device, and only once Alto itself asked the file's owner, naming that app: the Files app only asks.
//
// Whose fork an app is comes from what this shell wrote down as it made the fork (AppSource.of, src/apps/fork/fork.ts), and
// the fork's key being one this device holds. A bundle's alto.heritage is credit anyone can write: an app that only
// says it was forked from Mail is never offered Mail's files.
import { movedFromOf, type InstalledApp } from "../apps/records/model";
import type { Heritage } from "../../../../packages/app-bundle/src/swbn/manifest";

/** What this needs of an installed app. */
export interface ForkApp {
  id: string;
  bundleId: string;
  name: string;
  /** How it got here: `kind: "fork"` only for one the shell's Fork made, with `of`, the app it forked. */
  source?: { kind: string; of?: string };
  /** The did:key this device signed it with, when it did. */
  signedHere?: string;
  heritage?: Heritage[];
  /** What it ran as before (apps/records/model.ts movedFromOf reads both): a fork made then names one of those DIDs. */
  movedFrom?: InstalledApp["movedFrom"];
  formerOrigins?: InstalledApp["formerOrigins"];
}

/** What this needs of a listed file. */
export interface ForkFile {
  title: string;
  /** "device", "cloud" or a host's name. */
  host: string;
  liveWorker?: string;
  role?: string;
  workspace?: unknown;
  app: Pick<ForkApp, "id" | "bundleId" | "movedFrom" | "formerOrigins">;
}

/** Whether a copy of the file can be made at all: a file on the Alto cloud that the user owns. Its app needn't be here. */
export const mayFork = (f: ForkFile): boolean => f.host === "cloud" && !!f.liveWorker && f.role === "owner" && !f.workspace;

/** The app this one was forked from on this device, by the shell's own record; undefined for any app the shell's Fork didn't make. */
function forkedHere(a: Pick<ForkApp, "bundleId" | "source" | "signedHere" | "heritage">): string | undefined {
  // Made by Fork, under a key this device holds: nobody else's bundle is either.
  if (a.source?.kind !== "fork" || !a.signedHere || a.signedHere !== a.bundleId) return undefined;
  // A fork made before the shell kept `of` has the heritage the shell itself wrote as it forked.
  return a.source.of ?? a.heritage?.at(-1)?.did;
}

/** The forks of an app that the person made on this device. Heritage alone never makes an app one of them. */
export function forksOf<T extends Pick<ForkApp, "bundleId" | "source" | "signedHere" | "heritage">>(app: Pick<ForkApp, "bundleId" | "movedFrom" | "formerOrigins">, apps: Iterable<T>): T[] {
  const dids = [app.bundleId, ...movedFromOf(app)];
  return [...apps].filter((a) => a.bundleId !== app.bundleId && dids.includes(forkedHere(a) ?? ""));
}

/** What a fork call does, or why it is refused: the file's LiveWorker, and the fork it goes into (absent: a duplicate). */
export function forkPlan<T extends ForkApp>(f: ForkFile, apps: Iterable<T>, into: unknown): { liveWorker: string; into?: T } | { error: string; message: string } {
  if (f.host !== "cloud" || !f.liveWorker || f.workspace) return { error: "unsupported", message: "Only files in the Alto cloud can be forked yet." };
  if (f.role !== "owner") return { error: "forbidden", message: `Only its owner can fork ${f.title}.` };
  if (into === undefined) return { liveWorker: f.liveWorker };
  const fork = forksOf(f.app, apps).find((a) => a.bundleId === into);
  if (!fork) return { error: "not-a-fork", message: "A file can be forked only into a fork of its app that you made on this device." };
  return { liveWorker: f.liveWorker, into: fork };
}
