// A copy of assistant-ui/board packages/cli/src/exit.ts at f361c8d0b25938bc2726bf98ccf9bdd89d774b7c: change it there, then pnpm -C packages/cli sync:board.
/**
 * The one rule for whether a refused call is the caller's to act on (exit 2, which bin/failure-log.js doesn't log) or
 * a failure (exit 1, logged): the CLI's (client.ts), the board's own commands (apps/board src/actor/cli.ts) and the
 * Alto CLI's own commands (its host.ts) all ask it. The caller's: a 4xx that the server coded (its answer names the
 * refusal), but 429. A 5xx, a 429 or an answer with no code (a proxy's or platform's page) is a failure.
 */
export const callersMistake = (status: number, coded: boolean): boolean => coded && status >= 400 && status < 500 && status !== 429;
