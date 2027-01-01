// What Chat's file keeps, for its host (../backend/src/host.ts) and its page (../src) alike. Plain, so the page takes it without the
// host's code.
import { cut } from "../../../packages/protocol/src/cut";

/** The draft a conversation is about: its id (alto.drafts), which only the browser that made it knows, and its name. */
export type Made = { id: string; name: string };
/** A conversation as the sidebar lists it. `at`: when it was last added to. `rev`: counts its changes, so a page knows to read it again. */
export type Head = { id: string; title: string; at: number; rev: number; made?: Made; /** The newest turn in it (Saw), none in one nothing was said in since turns are counted. */ turn?: string; /** It moved here from Alto's earlier chat, and its original is here whole (originals.ts): of when, in that browser. */ original?: number } & Marks;
/** What the person did to a conversation, which adds nothing to it. `pinned`: over the others in the list. `archived`: out of it, but for Filter by's Archived, until something is said in it. `named`: its title is theirs, not its first message's. `forked`: it is a copy of another, which may have the same title. */
export type Marks = { pinned?: true; archived?: true; named?: true; forked?: true };
/** Conversations, the one added to last first. */
export type State = { chats: Head[]; /** None in a file from before it kept them. */ favorites?: Favorite[] };

/**
 * A model the person starred, with all that picking it takes: where it runs ("browser", or a computer as Alto names it
 * for Chat), whose it is, the model, and how hard it thinks, if it was picked with a level. `names`: what each is called,
 * as it was when starred, so the list reads without asking every computer. One of a place, provider and model at most.
 */
export type Favorite = { place: string; provider: string; model: string; effort?: string; names: { place: string; provider: string; model: string; effort?: string } };
/** As many as the file keeps: it is a short list. */
export const MAX_FAVORITES = 12;
/** Whether two are the same model in the same place. */
export const sameFavorite = (a: Pick<Favorite, "place" | "provider" | "model">, b: Pick<Favorite, "place" | "provider" | "model">) => a.place === b.place && a.provider === b.provider && a.model === b.model;

/** The conversations as Alto's panel lists them under History (../src/panel.ts). `chats`: without the archived ones, and none until they are known, the one added to last first. `open`: the one that shows, a new one without. */
export type Listed = {
  chats?: { id: string; title: string; at: number; pinned?: true; forked?: true; /** It is being answered. */ running?: true }[];
  open?: string;
  /** This browser has some from Alto's earlier chat too, which only Chat's own page lists. */
  earlier?: true;
};

/** What a message links to: `to` is a file's or an app's address in Alto, or the id of a conversation here. `icon`: an app's own, a data: address, and `color` the one it is known by. */
export type Linked = { kind: "file" | "app" | "chat"; to: string; app?: { did: string; name: string; ext?: string }; icon?: string; color?: string };
/**
 * A picture (a data: address) or a text file, as it was attached, or something linked, with what the assistant may know of it as its text.
 * `at`: where the tags of a link start in the message's words. One from before Jan 1, 2027 has none.
 */
export type Attached = { name: string; type: "image" | "text"; data: string; link?: Linked; at?: number[] };
/** What an answer is made of, in order: words, and what the assistant did. Long input and output are cut (MAX_KEPT). */
export type Part = { type: "text"; text: string } | { type: "step"; name: string; input: Record<string, unknown>; output?: unknown; error?: string; /** For a step in a file (its app's tool): the file, by its app's name and its own as JSON, as they were then. Steps kept before Dec 29, 2026 have none. */ of?: string; /** Beside it, Alto's key for that file (FrontOffer.key), which tells it from others of its name. */ key?: string };
/** Why an answer ended before its end: a code ("stopped" by the person, else the error's) and the words for it. */
export type Stop = { code: string; message: string };
export type Message =
  | { id: string; from: "person"; text: string; files?: Attached[] }
  /** `going`: the device writing the answer. `retained`: while waiting for a replacement, the parts and stop still belong to the previous answer. `model`: the one that answered, where it isn't the one asked for. `again`: it took the place of an earlier answer, with its id. */
  | { id: string; from: "assistant"; parts: Part[]; going?: string; retained?: true; stop?: Stop; model?: string; again?: true };

/** When writing ends, only an unfinished answer takes the new reason for stopping. */
export function withoutWriter({ going, retained, ...answer }: Extract<Message, { from: "assistant" }>, stop?: Stop) {
  return going && !retained ? { ...answer, stop } : answer;
}

/**
 * What the page saw of a conversation, for a delete that arrives after it went on somewhere else (alto-ui/as-seen): its
 * newest turn, and its original. A turn is a question, an answer that began, or one that ended, not each step of an
 * answer: who deletes a conversation while it is answered saw that it is. `own`: this page's own turns, which are
 * seen too.
 */
export type Saw = { turn: string | null; original: number | null; own: string[] };
/** A question's turn is its message's id, an answer's the id of the run that writes it, and its end this. */
export const endOf = (run: string) => `${run}:end`;
export const beganBy = (turn: string) => turn.replace(/:end$/, "");
/** Whether the page saw `turn`: it was the newest one then, or is one of the page's own. */
export const sawTurn = (turn: string | undefined, saw: Saw): boolean => (turn ?? null) === (saw.turn ?? null) || (!!turn && Array.isArray(saw.own) && saw.own.includes(beganBy(turn)));

/** Why another original isn't put in the place of the one here. */
export const DIFFERS = "Your account has a different version of this conversation, so it was left as it is.";

export const MAX_CHATS = 1000;
/** The longest message, as JSON: a request to a file takes 1 MB. */
export const MAX_MESSAGE = 900_000;
/** The bytes of one part of an original (originals.ts): a request to a file takes 1 MB. */
export const PART = 1_000_000;
/** The most of one piece of a step's input or output that is kept. */
export const MAX_KEPT = 4000;
export const MAX_TITLE = 80;
export const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** A conversation is named by its first question, until the person names it. */
export const titleOf = (text: string): string => cut(text.replace(/\s+/g, " ").trim(), MAX_TITLE) || "Attachment";

/** `head` named, pinned or archived as it says: an archived one isn't pinned any more. */
export function marked(head: Head, { title, pinned, archived }: { title?: string; pinned?: boolean; archived?: boolean }): Head {
  const next: Head = { ...head };
  if (typeof title === "string" && title.trim()) Object.assign(next, { title: titleOf(title), named: true });
  if (pinned !== undefined) pinned ? (next.pinned = true) : delete next.pinned;
  if (archived !== undefined) archived ? ((next.archived = true), delete next.pinned) : delete next.archived;
  return next;
}
