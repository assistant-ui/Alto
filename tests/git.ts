import { join } from "node:path";

/**
 * The git config of git in the tests, and in what they start: tests/gitconfig, none of the machine's, as on CI. A
 * machine's global hooks (TraceHub's run a node process on each commit) made one test's git ten times slower.
 */
export const GIT_CONFIG_ENV = { GIT_CONFIG_GLOBAL: join(import.meta.dirname, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1" };
