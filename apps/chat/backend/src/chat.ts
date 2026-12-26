// What Chat's file keeps, for its host (host.ts) and its page (../../src) alike. Plain, so the page takes it without the
// host's code.

/** The draft a conversation is about: its id (alto.drafts), which only the browser that made it knows, and its name. */
export type Made = { id: string; name: string };
/** A conversation as the sidebar lists it. `at`: when it was last added to. `rev`: counts its changes, so a page knows to read it again. */
export type Head = { id: string; title: string; at: number; rev: number; made?: Made; /** It moved here from Alto's earlier chat, and its original is here whole (originals.ts): of when, in that browser. */ original?: number };
/** Conversations, the one added to last first. */
export type State = { chats: Head[] };

/** A picture (a data: address) or a text file, as it was attached. */
export type Attached = { name: string; type: "image" | "text"; data: string };
/** What an answer is made of, in order: words, and what the assistant did. Long input and output are cut (MAX_KEPT). */
export type Part = { type: "text"; text: string } | { type: "step"; name: string; input: Record<string, unknown>; output?: unknown; error?: string };
/** Why an answer ended before its end: a code ("stopped" by the person, else the error's) and the words for it. */
export type Stop = { code: string; message: string };
export type Message =
  | { id: string; from: "person"; text: string; files?: Attached[] }
  /** `going`: it was still being written when this was kept, on the device with this id. `model`: the one that answered, where it isn't the one asked for. `again`: it took the place of an earlier answer, with its id. */
  | { id: string; from: "assistant"; parts: Part[]; going?: string; stop?: Stop; model?: string; again?: true };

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

/** A conversation is named by its first question. */
export const titleOf = (text: string): string => text.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE) || "Attachment";
