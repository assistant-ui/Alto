// An app's own tools, as it makes them for Alto's assistant (alto.experimental.assistant; gone.ts `offering` puts the person's question before what one takes away).
import { misfit } from "./tool-input";

/** The most one answer brings, in characters. */
export const WHOLE = 240_000;

/**
 * A change it is about to make. `title`: what it does, as "Add a note". `lines`: the words that go (`was`) and those that come (`now`), and
 * where both are the same, that stay. The person reads them, and the words an answer takes away are counted from them (gone.ts), so each
 * word that goes or comes is in them. `loses`: something could be gone with it, so the person is asked first.
 */
export type Change = { title: string; lines?: { was?: string; now?: string }[]; loses?: boolean };
/** `turn`: the answer that calls it. `change`: what it says of a change before it makes it, or nothing where it will refuse the input. */
export type OwnTool = { name: string; description: string; inputSchema: object; execute(input: any, how: { turn: string; signal: AbortSignal }): Promise<object>; change?: (input: any) => Change | undefined };
/** Makes a tool of `act`, whose answer goes to the model, no more of it than WHOLE. `less`: how to ask for less. A call its schema refuses is stopped before anything else. */
export const tooling =
  (less: string) =>
  ({ act, ...about }: Omit<OwnTool, "execute"> & { act: (input: any, turn: string, signal: AbortSignal) => object | Promise<object> }): OwnTool => ({
    ...about,
    execute: async (input: unknown, { turn, signal }) => {
      const wrong = misfit(about.inputSchema, input);
      if (wrong) throw new Error(wrong);
      const answer = await act(input, turn, signal);
      const size = JSON.stringify(answer).length;
      if (size > WHOLE) throw new Error(`That is ${size.toLocaleString("en-US")} characters, and one answer has ${WHOLE.toLocaleString("en-US")} at most. ${less}`);
      return answer;
    },
  });
