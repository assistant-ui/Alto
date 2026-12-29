/** The classes with an object for each app, key, relay or person, which may name someone. */
export const ALL = ["AppStore", "MintStore", "HookRelay", "Inbox"] as const;

/** The classes that keep something sealed with the cloud's secret (Sealed). */
export const SEALING = ["AiAccount", "GithubAccount", "AppStore", "MintStore", "RecoveryLog"] as const;

/** How long after it was asked for an account may be deleted. */
export const GRACE_MS = 30 * 24 * 3600_000;
