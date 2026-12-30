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
  /** Only from a check run against the live cloud (ALTO_GUEST_TEST_KEY): lets it in while drafts are off. `address`: as if from there, one of 192.0.2.0/24. */
  test?: { key: string; address?: string };
}
export interface GuestMade {
  id: string;
  guest: string;
  token: string;
  user: string;
  app: string;
  exp: number;
  expiresAt: number;
  lifetime: number;
}

/** GET /api/cloud/guest: null without a guest. */
export type GuestDrafts = { guest: string; drafts: { app: string; id: string; opened: number }[] } | null;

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
 * What a draft's file answers a call it doesn't take, by `error`. Its readers name the code from here (the runner and the
 * cloud's entry that say it; cloudTransport and Alto's shell that read it), so one that changes names them. alto-ui reads
 * them too and spells them out, as it imports nothing from outside itself (storage/begun.ts, storage/begun-queue.ts,
 * kit/toasts.tsx, files/live.tsx). Spelled out as well, as they are text or another answer: "guest-fast" as the first
 * word of the error a draft's own storage throws (facet/storage.ts) and in the log's pattern for it (entrypoints.ts),
 * "guest-day" where no draft could be made (guest.ts), and "try-again" wherever Alto says it of something else.
 *   day    nothing more today: read-only, then shut (429)
 *   wait   it used more than it was given for the moment: soon again (429)
 *   again  Alto can't tell just now: soon again (503)
 */
export const DRAFT_ANSWER = { day: "guest-day", wait: "guest-fast", again: "try-again" } as const;
export type DraftAnswer = (typeof DRAFT_ANSWER)[keyof typeof DRAFT_ANSWER];

/** All a day gives to people without an account is given: a draft is read-only, then shut, until there is more or the day is over. */
export const DAY_OVER = "Alto has given all it can today to people without an account. Sign in to keep your work and go on.";
