// Handing a cloud file over to somebody on it (workers/cloud/files/sharing/hand-over.ts), as the shell asks for it: the shell's own calls,
// never an app's. Off, or on a cloud from before it, there is none of it to see.

import { shareCall } from "../../runtime/live-workers/sharing";
import { limited } from "../../lib/answer-limit";
import { fileName } from "../../lib/shown-name";
import type { Role } from "../../lib/live-workers/model";
import type { Declined, HandOverLook } from "../../../../cloud/files/sharing/hand-over";
import { cloudJson, CloudError } from "../../platform/cloud/request";
import { dropCloudTreeCache } from "../listing/cloud-cache";
import { cloudTree, WHOLE } from "../listing/cloud-tree";

export type { Declined, HandOverLook };
/** A cloud file, by its app's DID and its id. */
export interface OwnedFile {
  app: string;
  file: string;
  title: string;
}
/** What somebody asks this person to take over. */
export interface HandOverAsk {
  id: string;
  app: string;
  file: string;
  byHandle?: string;
  title?: string;
  at: number;
  expiresAt: number;
}
export interface FilePerson {
  id: string;
  role: Role | null;
  name?: string;
  handle?: string;
  image?: string;
}

const soon = <T,>(kind: "read" | "change", path: string, init?: RequestInit): Promise<T> =>
  limited(kind, () => new CloudError("unreachable", kind === "read" ? "The Alto cloud didn't answer. Try again." : "The Alto cloud didn't answer. It may be done all the same: look before you try again."), (signal, heard) => cloudJson<T>(path, { ...init, signal }).finally(heard));

/** The cloud said that files can't be handed over: this page doesn't ask again. */
let off = false;
/** Whether files can be handed over here, and what this person is asked to take over. */
export async function handOvers(): Promise<{ on: boolean; handOvers: HandOverAsk[] }> {
  if (off) return { on: false, handOvers: [] };
  const r = await soon<{ on: boolean; handOvers: HandOverAsk[] }>("read", "/hand-overs").catch((e: unknown) => {
    // A cloud from before it.
    if (e instanceof CloudError && e.code === "not-found") return { on: false, handOvers: [] };
    throw e;
  });
  off = !r.on;
  return { on: r.on, handOvers: r.handOvers.map((a) => ({ ...a, title: fileName(a.title) })) };
}

/** What Share shows of it: to its owner, who is asked, and who declined it lately. */
export const handOverOf = (f: Pick<OwnedFile, "app" | "file">): Promise<HandOverLook | Declined> => soon("read", `/hand-overs/file?${new URLSearchParams({ app: f.app, file: f.file })}`);

export async function lookHandOver(f: Pick<OwnedFile, "app" | "file">): Promise<HandOverLook> {
  const look = await handOverOf(f);
  if ("declined" in look) throw new CloudError("declined", "You declined to take this file over.");
  return look;
}

async function press<T>(f: Pick<OwnedFile, "app" | "file">, body: object): Promise<T> {
  const r = await soon<T>("change", "/hand-overs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, app: f.app, file: f.file }) });
  // Whose it is may have changed: the next listing says.
  dropCloudTreeCache();
  return r;
}
export const askHandOver = (f: OwnedFile, to: string) => press<{ id: string; expiresAt: number }>(f, { op: "ask", to });
export const takeBackHandOver = (f: OwnedFile, id: string) => press<{ ok: true }>(f, { op: "back", id });
export const declineHandOver = (a: HandOverAsk) => press<{ ok: true }>(a, { op: "decline", id: a.id });
/** They would take it after all: the owner hears so, and can ask them again. */
export const wouldTakeOver = (f: Pick<OwnedFile, "app" | "file">) => press<{ ok: true }>(f, { op: "willing" });
export const acceptHandOver = (a: HandOverAsk, keepOpen: boolean) => press<{ ok: true }>(a, { op: "accept", id: a.id, ...(keepOpen ? { keepOpen } : {}) });

/** Who is on the file, its owner first. */
export const filePeople = (f: Pick<OwnedFile, "app" | "file">): Promise<FilePerson[]> => shareCall<{ people: FilePerson[] }>({ did: f.app }, f.file, "_people").then((r) => r.people);

/** This person's own cloud files that somebody else is on. */
export async function sharedFilesOwned(user: string): Promise<OwnedFile[]> {
  const { files } = await cloudTree(user, WHOLE);
  return files
    .filter((f) => f.role === "owner" && f.shared)
    .map((f) => ({ app: f.app.did, file: f.id, title: fileName(f.title) ?? "Untitled" }))
    .sort((a, b) => a.title.localeCompare(b.title));
}
