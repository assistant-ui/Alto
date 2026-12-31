// Who may read or change what a file keeps secret (a pasted token, a provider's key, a sign-in): its owner, in the
// app's own page. One rule for every LiveWorker that keeps one.

/** A LiveWorker's caller (env.alto.caller()), as far as the rule reads it. */
export type Caller = { role?: string; user?: string; via?: string; web?: boolean; signed?: boolean; serving?: unknown };

const inApp = (c: Caller) => !c.via && !c.web && !c.signed && !c.serving;

/**
 * Whether the call is the file's owner's own, from the app's page. Not a command line's or an agent's (`via`), not
 * another file's, not the open web's or a signed address's, and not the host's own call for another app (`serving`).
 */
export const ownerInApp = (c: Caller | undefined): boolean => c?.role === "owner" && inApp(c);

/** Only for a screen's limited read. A locked screen loses the owner's role but keeps their verified user id. */
export const ownerMayLook = (c: Caller | undefined, owner?: string): boolean =>
  ownerInApp(c) || (c?.role === "viewer" && inApp(c) && !!owner && c.user === owner);
