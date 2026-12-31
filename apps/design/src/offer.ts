// What Alto's assistant may use in Design (alto.experimental.assistant): the page that is open read, and for who can change it changed, by the
// same tools as the app's own assistant has (assistant.ts). Undo takes a change back, for 30 steps and until somebody else changes something. So before
// it replaces most of a layer's words, or many bit by bit, Alto shows the person those and asks (`loses`), as in Pages. Before it removes a layer too. It can't unlock one.
import { alto } from "@alto-os/sdk";
import { offering } from "alto-ui/gone";
import { offerUndone } from "alto-ui/undone";
import type { OfferedTool } from "../../../packages/sdk/src/experimental-assistant";
import { RULES, toolsOf, type Desk } from "./assistant";

const STARTERS = { edit: ["Make a sign-in screen", "Tidy up the spacing", "Make a dark version of this screen"], read: ["Describe this design", "What could be clearer here?"] };

/** Offers it what `desk` has, until `stop`. Only once Alto said that the assistant works here (onReady): what it draws counts as code, and only an Alto that says so asks the person about that. */
export const offerDesign = (desk: () => Desk, canEdit: boolean) => offerUndone((what) => alto.experimental.assistant.offer(what), ({ wrote, read }) => {
  const offered = offering();
  const tools = toolsOf(desk, canEdit, () => {}, () => {
    throw new Error("Nothing was done: you can't put pictures from other sites in a design. Leave the picture out, or draw it as an SVG. The person can bring in Paper's JSX with its pictures themselves, or insert a picture.");
  }).map((tool): OfferedTool => {
    const { name, description = "" } = tool;
    const own = offered(tool);
    if (name === "read_design")
      return {
        name,
        writes: "nothing",
        ...own,
        description: `${description} It is the page that is open now. selected: the layer the person has selected, which "this" is. undone: the person pressed Undo or Redo since you last read all of it, so a change of yours may be gone or back.${canEdit ? "" : " They can look at this design and not change it: only its owner and editors can."}`,
        execute: async (input, how) => {
          const { selected } = desk();
          const answer = (await own.execute(input, how)) as object;
          const undone = !input.id && read();
          return { ...answer, ...(selected && { selected }), ...(undone && { undone }) };
        },
      };
    return {
      name,
      ...own,
      execute: async (input, how) => {
        const answer = await own.execute(input, how);
        wrote();
        return answer;
      },
      description: `A screen, a page or anything else they ask you to make or draw goes in this design: a new screen is a new artboard. ${RULES} Read what you change with read_design first. Alto asks the person before a layer is removed. Everyone on the file sees a change at once, and Undo in the page brings the design back.\n${description}`,
    };
  });
  return { starters: STARTERS[canEdit ? "edit" : "read"], tools };
});
