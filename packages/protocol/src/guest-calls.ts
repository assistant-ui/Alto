// The shell's calls for drafts made without an account, as the shell sends them and the cloud reads them (ShellEntry's
// /guest routes): one type for both, so that neither changes alone.

/** POST /api/cloud/guest/drafts: a new draft. `once`: the same create sent again finds the first's. */
export interface GuestMake {
  app: string;
  class: string;
  /** The build it runs, which the cloud has. */
  hash: string;
  /** The page's key, which the answer's app token is bound to. */
  jkt: string;
  once: string;
  title?: string;
}
export interface GuestMade {
  id: string;
  title?: string;
  guest: string;
  token: string;
  user: string;
  app: string;
  exp: number;
  expiresAt: number;
  lifetime: number;
}

/** GET /api/cloud/guest: null without a guest. */
export type GuestDrafts = { guest: string; drafts: { app: string; id: string; title?: string; opened: number }[] } | null;

/** GET /api/cloud/guest/room: whether a new visitor would get a draft now. It counts nothing, and a create may still be refused. */
export interface GuestRoom {
  room: boolean;
}

/** POST /api/cloud/guest/claim: these drafts, by id, become the account's that is signed in. `tz`: an IANA zone, for a date in a name. */
export interface GuestClaim {
  ids: string[];
  tz?: string;
}
export interface GuestClaimed {
  /** Those of `ids` that are the account's now. */
  moved: string[];
  /** How many of them aren't yet: ask again. */
  left: number;
}

/** POST /api/cloud/guest/delete: these drafts go for good. */
export interface GuestDelete {
  ids: string[];
}
export interface GuestDeleted {
  deleted: string[];
}

/** Why no draft was made, or a draft doesn't answer, by its `error`. */
export interface GuestRefusal {
  error: string;
  message: string;
  /** When it may be asked again (ms), wherever the cloud knows. */
  until?: number;
  /** The build the cloud lacks. */
  hash?: string;
}

/**
 * What a draft's file answers a call it doesn't take, by `error`. The cloud says them through draftFail (answers.ts),
 * which takes no other; cloudTransport and Alto's shell read them by name. So one that changes names its readers, but for
 * two that spell them out: alto-ui, which imports nothing from outside itself (storage/begun.ts, storage/begun-queue.ts,
 * kit/toasts.tsx, kit/waiting.tsx), and the app's own isolate, where "guest-fast" is the first word of an error's text
 * (facet/storage.ts). "guest-day" where no draft could be made is another call's answer (guest.ts).
 *   day    nothing more today: read-only, then shut (429)
 *   wait   it used more than it was given for the moment: soon again (429)
 *   again  Alto can't tell just now: soon again (503)
 *   pages  as many pages are connected to it as it takes, and none could give its place to this one: once one goes (429)
 */
export const DRAFT_ANSWER = { day: "guest-day", wait: "guest-fast", again: "try-again", pages: "guest-pages" } as const;
/** A draft's page whose place a newer page took: its socket's close code, and what cloudTransport names the stopped connection. */
export const DRAFT_DISPLACED = { close: 4409, code: "guest-displaced" } as const;
/** What the one page too many is told. */
export const DRAFT_PAGES_FULL = "This draft is open in too many tabs. Close one and try again.";
export type DraftAnswer = (typeof DRAFT_ANSWER)[keyof typeof DRAFT_ANSWER];

/** All a day gives without an account is given, to everybody or to this network or draft alone: a draft is read-only, then shut, until there is more or the day is over. */
export const DAY_OVER = "That's all Alto can give here today without an account. Sign in to keep your work and go on.";
