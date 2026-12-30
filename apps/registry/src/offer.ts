// What Alto's assistant may use in Registry (alto.experimental.assistant): the components read, the team's and Alto's, and for
// who can change the file added and changed, by the same tools as the app's own assistant has (assistant.ts). While the person writes a component it
// works on that instead, in what they haven't saved. It can't remove one: that is gone for everyone, so it stays the person's.
import { alto } from "@alto-os/sdk";
import type { Offer, OfferedTool } from "../../../packages/sdk/src/experimental-assistant";
import { byPath, codeGuide, listed, toolsOf, type Desk } from "./assistant";
import { HOME } from "./home";
import { ALL } from "./kit";

/** What the person can do here now. */
export type Mode = "add" | "write" | "read";
/** What each tool is called there, where it stands among others' tools. */
const NAMES: Readonly<Record<string, string>> = { read: "read_component", add: "add_component", save: "change_component", write: "change_draft" };
const STARTERS: Record<Mode, string[]> = {
  add: ["What is in this registry?", "Make a price card", "Make an icon of a paper plane"],
  write: ["Add a loading state", "Check this for the keyboard and dark mode"],
  read: ["What is in this registry?", "Which one do I use for a menu?"],
};
const NOTHING = { type: "object", properties: {} };

/**
 * Offers it what `desk` has, until the function it answers is called. `ready`: Alto said that the assistant works here (onReady). Until
 * then nothing that writes is offered: a component is code, and only an Alto that says so asks the person about that (`writes`).
 */
export function offerComponents(desk: () => Desk, mode: Mode, ready: boolean): () => void {
  /** The version of each component it has read: what it changes is a change to that one. */
  const seen = new Map<string, number>();
  /** The person's draft as it read it last: what they typed since stays. */
  let draft: string | undefined;
  /** What it wrote in the editor last. */
  let wrote: string | undefined;
  const page = (): Desk => {
    const { open, ...rest } = desk();
    return { ...rest, ...(open && { open: { ...open, write: (made) => ((wrote = JSON.stringify({ title: made.title, about: made.about, files: made.files })), open.write(made)) } }) };
  };
  const now = () => {
    const { open } = desk();
    if (!open) throw new Error("They closed the editor.");
    return open;
  };
  const guide = mode === "read" ? "" : codeGuide();
  const own = toolsOf(page, seen, () => {}).filter((tool) => ready || tool.name === "read").map(({ name, description = "", inputSchema, execute }): OfferedTool => {
    const about = {
      name: NAMES[name]!,
      ...(name === "read" && { writes: "nothing" as const }),
      inputSchema: inputSchema as Record<string, unknown>,
      description: name === "add" ? `${description} They all have it at once, and there is no undo. Press Run on the page shows it: you can't see or run one.\n${guide}` : name === "save" ? `${description} They all have it at once, and there is no undo. Alto's own can't be changed: for one like that, add a new one. A component can't be removed here: the person does that, with Edit on it and then Remove.` : name === "write" ? `${description} Read it with read_draft first.\n${guide}` : description,
    };
    if (name !== "write") return { ...about, execute };
    return {
      ...about,
      execute: async (input: unknown) => {
        if (draft === undefined) throw new Error("Read it with read_draft first.");
        if (JSON.stringify(now().draft) !== draft) throw new Error("They changed it since you read it. Read it again with read_draft, and keep what they wrote.");
        const answer = await execute(input as never);
        // Known again once the editor has drawn just that. Where the person typed meanwhile it never does, so it is read again.
        draft = undefined;
        for (let tries = 0; draft === undefined && tries < 50; tries++) {
          await new Promise((done) => setTimeout(done, 20));
          if (JSON.stringify(desk().open?.draft) === wrote) draft = wrote;
        }
        return answer;
      },
    };
  });
  const tools: OfferedTool[] = [
    {
      name: "list_components",
      writes: "nothing",
      description: `The components by name: those the team added here, and Alto's own. Each has its command under it on the page, with a button that copies it: one of Alto's is npx shadcn@latest add ${HOME}/<name>.json, and a team's needs an address that works for an hour, which only that button makes. Call components by their titles.${mode === "read" ? " The person can look at this registry and not change it." : ""}`,
      inputSchema: NOTHING,
      execute: () => ({ team: desk().components.map(listed), alto: ALL.map(([name, title, about]) => ({ name, title, about })) }),
    },
    ...own,
  ];
  if (mode === "write")
    tools.push({
      name: "read_draft",
      writes: "nothing",
      description: 'The component the person is writing in the editor now, which "this" is. Only they see it until they save it, with the button at the top right. The others can\'t be changed meanwhile.',
      inputSchema: NOTHING,
      execute: () => {
        const open = now();
        draft = JSON.stringify(open.draft);
        return { ...(open.name ? { name: open.name } : { new: true }), title: open.draft.title, about: open.draft.about, files: byPath(open.draft.files) };
      },
    });
  return alto.experimental.assistant.offer({ starters: STARTERS[mode], tools } satisfies Offer);
}
