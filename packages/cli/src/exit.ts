/**
 * The one rule for whether a refused call is the caller's to act on (exit 2, which bin/failure-log.js doesn't log) or
 * a failure (exit 1, logged): the CLI's (client.ts), the inbox's own commands (apps/inbox src/actor/cli.ts) and the
 * Alto CLI's own commands (its host.ts) all ask it. The caller's: a 4xx that the server coded (its answer names the
 * refusal). An inconclusive status or an answer with no code (a proxy's or platform's page) is a failure.
 */
export const callersMistake = (status: number, coded: boolean): boolean => coded && status >= 400 && !inconclusive(status);

/** The statuses that say nothing of what was asked: whether it was done is unknown. The one list of them; any other answer is final. */
export const inconclusive = (status: number): boolean => status >= 500 || status === 408 || status === 425 || status === 429;
