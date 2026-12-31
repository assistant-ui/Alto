// What Alto's assistant may use in Registry (alto.experimental.assistant): the components read, the team's and Alto's, and for
// who can change the file added and changed, by the same tools as the app's own assistant has (assistant.ts). While the person writes a component it
// works on that instead, in what they haven't saved. Alto asks before it takes away what is there. It can't remove one: that is gone for everyone, so it stays the person's.
import { alto } from "@alto-os/sdk";
import { offering } from "alto-ui/gone";
import type { Offer, OfferedTool } from "../../../packages/sdk/src/experimental-assistant";
import { AFTER_ADD, codeGuide, COMMANDS, listed, toolsOf, type Desk } from "./assistant";
import { ALL } from "./kit";

/** What the person can do here now. */
export type Mode = "add" | "write" | "read";
/** What each tool is called there, where it stands among others' tools. */
const NAMES: Readonly<Record<string, string>> = { read: "read_component", add: "add_component", save: "change_component", read_draft: "read_draft", write: "change_draft" };
const STARTERS: Record<Mode, string[]> = {
  add: ["What is in this registry?", "Make a price card", "Make an icon of a paper plane"],
  write: ["Add a loading state", "Check this for the keyboard and dark mode"],
  read: ["What is in this registry?", "Which one do I use for a menu?"],
};
const NOTHING = { type: "object", properties: {} };

/**
 * Offers it what `desk` has, until the function it answers is called. Only once Alto said that the assistant works here (onReady): a component
 * is code, and only an Alto that says so asks the person about that (`writes`).
 */
export function offerComponents(desk: () => Desk, mode: Mode): () => void {
  const offered = offering();
  const guide = mode === "read" ? "" : codeGuide();
  const own = toolsOf(desk, () => {}).map(({ name, description = "", ...tool }): OfferedTool => ({
    ...offered({ name, ...tool }),
    name: NAMES[name]!,
    ...(name.startsWith("read") && { writes: "nothing" as const }),
    description: name === "add" ? `A component or an icon they ask you to make goes in this registry by this. ${description} They all have it at once, and there is no undo. ${AFTER_ADD} You can't see or run one.\n${guide}` : name === "save" ? `${description} They all have it at once, and there is no undo. Alto's own can't be changed: for one like that, add a new one. A component can't be removed here: the person does that, with Edit on it and then Remove.` : name === "write" ? `${description} Read it with read_draft first.\n${guide}` : description,
  }));
  const tools: OfferedTool[] = [
    {
      name: "list_components",
      writes: "nothing",
      description: `The components by name: those the team added here, and Alto's own. ${COMMANDS} Call components by their titles.${mode === "read" ? " The person can look at this registry and not change it." : ""}`,
      inputSchema: NOTHING,
      execute: () => ({ team: desk().components.map(listed), alto: ALL.map(([name, title, about]) => ({ name, title, about })) }),
    },
    ...own,
  ];
  return alto.experimental.assistant.offer({ starters: STARTERS[mode], tools } satisfies Offer);
}
