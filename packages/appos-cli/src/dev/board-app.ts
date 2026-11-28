/**
 * Where the Board's engine is, for `appos board dev-server` and the Board module's tests: the board app of a Board
 * checkout (assistant-ui/board `apps/board`), named by APPOS_BOARD_APP, since this repository doesn't have it. Its
 * source is TypeScript Node runs as is, with its own node_modules beside it.
 *   APPOS_BOARD_APP=~/code/board/apps/board pnpm -C packages/appos-cli test
 */
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ENTRY = { node: "src/node.ts", protocol: "src/protocol/board.ts" } as const;

/** The module to import for `board-app/<part>`, or undefined when no Board checkout is named. */
export function boardApp(part: keyof typeof ENTRY, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const dir = env.APPOS_BOARD_APP?.trim();
  return dir ? pathToFileURL(resolve(dir, ENTRY[part])).href : undefined;
}
