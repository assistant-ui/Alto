/**
 * An inbox's routing rule: which new work it takes. The templates a new inbox can start from (`alto inbox attach` and `alto inbox
 * setup --routing-template <name>`), and each attached board's rule as `alto inbox routing` shows it. The guide that tells
 * an agent how to read the rules is the inbox's own (apps/inbox/src/prompts.ts).
 */

/** Routing rule templates a new inbox can start from. The owner edits the text. */
export const ROUTING_TEMPLATES: Record<string, string> = {
  personal: "File here: everything of mine that no other inbox's rule takes. Private; nobody else reads it.",
  "assistant-ui": [
    "File here: work on the assistant-ui product and its repositories (the assistant-ui GitHub organization: the library, cloud, docs, examples, internal tooling) that a teammate could pick up, review or needs to know about: bugs, features, releases, customer and community reports, pull requests that need a reviewer.",
    "Not here: personal reminders, 1:1 and HR matters, anything about a person, money or a customer's private data, and throwaway experiments nobody else needs. Those go to your personal inbox.",
    "A new task is its filer's (an agent's filing: its owner's) and goes to the Backlog unless the filer is starting it now; a teammate claims it there to take it. When unsure, file it in your personal inbox and ask your owner.",
  ].join("\n"),
};

export const DEFAULT_ROUTING = "No rule set. File here only what its owner says belongs here.";

