// A copy of assistant-ui/board packages/cli/src/routing.ts at fd6ca09ed085161bfa55d93c9b5ed2eff49f67b8: change it there, then pnpm -C packages/appos-cli sync:board.
/**
 * A board's routing rule: which new work it takes. The templates a new board can start from (`board attach` and `board
 * setup --routing-template <name>`, `board routing set --template <name>`), and each attached board's rule as `board
 * routing` shows it. The guide that tells an agent how to read the rules is the board's own (apps/board/src/prompts.ts).
 */
import type { DocumentResponse } from "./protocol.ts";

/** Routing rule templates a new board can start from. The owner edits the text. */
export const ROUTING_TEMPLATES: Record<string, string> = {
  personal: "File here: everything of mine that no other board's rule takes. Private; nobody else reads it.",
  "assistant-ui": [
    "File here: work on the assistant-ui product and its repositories (the assistant-ui GitHub organization: the library, cloud, docs, examples, internal tooling) that a teammate could pick up, review or needs to know about: bugs, features, releases, customer and community reports, pull requests that need a reviewer.",
    "Not here: personal reminders, 1:1 and HR matters, anything about a person, money or a customer's private data, and throwaway experiments nobody else needs. Those go to your personal board.",
    "A new task is its filer's (an agent's filing: its owner's) and goes to the Backlog unless the filer is starting it now; a teammate claims it there to take it. When unsure, file it on your personal board and ask your owner.",
  ].join("\n"),
};

export const DEFAULT_ROUTING = "No rule set. File here only what its owner says belongs here.";

/** `board routing`: each board, personal or shared, and its rule under it. */
export function rulesText(boards: { prefix: string; doc: DocumentResponse }[]): string {
  return boards
    .map(({ prefix, doc }) => [`${prefix} (${doc.board?.name ?? "not set up"}${doc.board?.claims === "implicit" ? ", personal" : ", shared"}):`, ...(doc.board?.routing ?? DEFAULT_ROUTING).split("\n").map((l) => `  ${l}`)].join("\n"))
    .join("\n\n");
}
