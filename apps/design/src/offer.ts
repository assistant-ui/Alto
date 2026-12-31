// What Alto's assistant may use in Design (alto.experimental.assistant): the page that is open read, and for who can change it changed, by the
// same tools as the app's own assistant has (assistant.ts). Undo takes a change back, for 30 steps and until somebody else changes something. So before
// it replaces most of a layer's words, or many bit by bit, Alto shows the person those and asks (`loses`), as in Pages. Before it removes a layer too. It can't unlock one.
import { alto } from "@alto-os/sdk";
import { offering } from "alto-ui/gone";
import type { Offer, OfferedTool } from "../../../packages/sdk/src/experimental-assistant";
import { RULES, toolsOf, type Desk } from "./assistant";

const STARTERS = { edit: ["Make a sign-in screen", "Tidy up the spacing", "Make a dark version of this screen"], read: ["Describe this design", "What could be clearer here?"] };

/** Offers it what `desk` has, until the function it answers is called. Only once Alto said that the assistant works here (onReady): what it draws counts as code, and only an Alto that says so asks the person about that. */
export function offerDesign(desk: () => Desk, canEdit: boolean): () => void {
  const offered = offering();
  const tools = toolsOf(desk, () => {}, () => {
    throw new Error("Nothing was done: you can't put pictures from other sites in a design. Leave the picture out, or draw it as an SVG. The person can bring in Paper's JSX with its pictures themselves, or insert a picture.");
  }).map((tool): OfferedTool => {
    const { name, description = "" } = tool;
    const own = offered(tool);
    if (name === "read_design")
      return {
        name,
        writes: "nothing",
        ...own,
        description: `${description} It is the page that is open now. selected: the layer the person has selected, which "this" is.${canEdit ? "" : " They can look at this design and not change it: only its owner and editors can."}`,
        execute: async (input, how) => {
          const { selected } = desk();
          return { ...((await own.execute(input, how)) as object), ...(selected && { selected }) };
        },
      };
    return {
      name,
      ...own,
      description: `A screen, a page or anything else they ask you to make or draw goes in this design: a new screen is a new artboard. ${RULES} Read what you change with read_design first. Alto asks the person before a layer is removed. Everyone on the file sees a change at once, and Undo in the page brings the design back.\n${description}`,
    };
  });
  return alto.experimental.assistant.offer({ starters: STARTERS[canEdit ? "edit" : "read"], tools } satisfies Offer);
}
