// When a move commits (did-moves.ts): how long it is held, and the times the Alto Recovery Log sets (recovery-log.ts). On
// their own here, so scripts/app-moves.mjs reads them too: its dry-run says which apps' moves commit at once.

/** How long both documents must keep pointing at each other before the move commits. */
export const MOVE_HOLD_HOURS = 72;
export const MOVE_HOLD_MS = MOVE_HOLD_HOURS * 60 * 60 * 1000;

/**
 * Times the log sets on an app's first entry instead of the moment it writes it, by app folder. Each is a decision to
 * shorten or skip the 72 hours for a move both DIDs already say, and shows for good as an entry whose `time` is before its
 * `published`. An app with any entry already gets no set time: one whose move was cancelled waits the whole 72 hours.
 */
export const SET_TIMES: Readonly<Record<string, string>> = {
  canvas: "2026-12-18T00:00:00Z",
  browse: "2026-12-18T00:00:00Z",
  baseline: "2026-12-18T00:00:00Z",
  stickies: "2026-12-18T00:00:00Z",
};
