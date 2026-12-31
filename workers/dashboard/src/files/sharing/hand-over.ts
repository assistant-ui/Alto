// Handing a cloud file over to somebody on it (workers/cloud/files/sharing/hand-over.ts), as the shell asks for it: the shell's own calls,
// never an app's. Off, or on a cloud from before it, there is none of it to see.

import { shareCall } from "../../runtime/live-workers/sharing";
import { everyWindow } from "../../platform/browser/every-window";
import { limited } from "../../platform/cloud/answer-limit";
import { fileName } from "../../../../../packages/protocol/src/shown-name";
import type { Role } from "../../../../../packages/protocol/src/live-workers";
import type { Declined, HandOverLook } from "../../../../cloud/files/sharing/hand-over";
import { noAnswer } from "../../platform/cloud/refusal";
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
  /** They accepted, and it is theirs then. */
  due?: number;
  /** Theirs already, as its owner's account was closed, or who got it so passed it on: to keep, or to pass on. */
  left?: "closed" | "passed";
}
export interface FilePerson {
  id: string;
  role: Role | null;
  name?: string;
  handle?: string;
  image?: string;
}

/** `ended`: runs as the request ends, and before that when it is given up on. */
const soon = <T,>(kind: "read" | "change", path: string, init?: RequestInit, ended = () => {}): Promise<T> => {
  const online = navigator.onLine;
  const late = () => {
    ended();
    return new CloudError("unreachable", kind === "read" ? "The Alto cloud didn't answer. Try again." : "The Alto cloud didn't answer. It may be done all the same: look before you try again.");
  };
  return limited(kind, late, (signal, heard) =>
    cloudJson<T>(path, { ...init, signal })
      .catch((e: unknown) => {
        // Out of reach: fetch's own words differ by browser.
        throw e instanceof TypeError ? new CloudError("unreachable", noAnswer(kind === "change" && online ? "once" : "repeatable")) : e;
      })
      .finally(() => {
        heard();
        ended();
      }),
  );
};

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

/** Something was pressed of a hand-over, whatever was heard of it and however late: Home reads again what this person is asked. */
export const handOverPressed = everyWindow("hand-over-pressed");
const press = <T,>(f: Pick<OwnedFile, "app" | "file">, body: object): Promise<T> =>
  soon<T>("change", "/hand-overs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, app: f.app, file: f.file }) }, () => {
    // Whose it is may have changed: the next listing says.
    dropCloudTreeCache();
    handOverPressed.tell();
  });
export const askHandOver = (f: OwnedFile, to: string) => press<{ id: string; expiresAt: number }>(f, { op: "ask", to });
export const takeBackHandOver = (f: OwnedFile, id: string) => press<{ ok: true }>(f, { op: "back", id });
export const declineHandOver = (a: HandOverAsk) => press<{ ok: true }>(a, { op: "decline", id: a.id });
/** They would take it after all: the owner hears so, and can ask them again. */
export const wouldTakeOver = (f: Pick<OwnedFile, "app" | "file">) => press<{ ok: true }>(f, { op: "willing" });
/** `due`: when it is theirs. */
export const acceptHandOver = (a: HandOverAsk, keepOpen: boolean) => press<{ ok: true; due?: number }>(a, { op: "accept", id: a.id, ...(keepOpen ? { keepOpen } : {}) });
/** The owner says what becomes of the file when their account closes and nobody took it over: deleted, or to an editor of it. */
export const whenGoneHandOver = (f: OwnedFile, deleted: boolean) => press<{ ok: true }>(f, { op: "when-gone", deleted });
/** Who got a file as its owner's account closed keeps it, or passes it on to the next editor. */
export const answerLeft = (a: HandOverAsk, how: "keep" | "pass-on") => press<{ ok: true }>(a, { op: how, id: a.id });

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
