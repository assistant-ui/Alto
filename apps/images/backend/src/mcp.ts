import { tool, toolResult, type StatewireMcp } from "statewire/mcp";
import { elsewhere, type McpCommands } from "../../../shared/mcp";
import { DRAW, drawnOf, EDIT, editOf, PLACE, placeIn, tell, tellThreads, TOUCH, touchOf, WHERE, type DrawAsk, type EditAsk, type TouchAsk } from "../../shared/agent";
import type { Look, Size } from "../../shared/picture";
import { reject } from "./check";
import type { Edits } from "./edits";
import type { Commands, Picture, State } from "./host";

/** How long an agent that looks waits for an open page to draw what was just changed. */
const DRAW_MS = 8000;

export const MCP_INSTRUCTIONS = `One picture, and what was done to it: people see it change as you do. look shows it, info says what was done. edit crops, turns, resizes, adjusts it and takes its background away; touch fills in, erases or restores a part under a brush; draw puts lines, arrows, boxes and words on it. None of that touches the original: undraw, untouch and edit take it off again. ${WHERE} People point with comments at what they want: comments reads them, comment answers or adds one, resolve settles one. wait_for_events waits for commented and changed. A person puts the picture here, on the page: one of theirs, or one a model made from their words. Another in its place starts over, and the ones before stay under Versions in the file's menu.`;

/** Which of these ids are none of a list. */
const missing = (ids: string[], list: { id: string }[]) => {
  const none = ids.filter((id) => !list.some((one) => one.id === id));
  return none.length ? { missing: none } : {};
};

export const imagesMcpTools = ({
  state,
  edits,
  picture,
  asNow,
  now,
  commands,
}: {
  state: State;
  edits: Edits;
  picture: () => Picture;
  asNow: () => string;
  now: () => { look: Look; full: Size };
  commands: McpCommands<Commands, "look" | "paint" | "unpaint" | "mark" | "unmark" | "comment" | "reply" | "resolve">;
}) => ({
  info: tool({
    description: "The picture's name and size in pixels as it shows, what was done to it (edits, touches, marks), and how many comments are open. picture is null when there is none yet.",
    parameters: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
    execute: () => ({ picture: state.picture && { name: state.picture.name, type: state.picture.type, ...tell(now(), { strokes: state.strokes, marks: state.marks, threads: state.threads }) } }),
  }),
  look: tool({
    description: "Shows the picture as it is now, with everything done to it, at most 1280 pixels on its longer side. White is under what is see-through. An open page draws it: right after a change this waits for that a moment, and says so when what it shows is from before.",
    parameters: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
    execute: async () => {
      picture();
      for (let waited = 0; state.drawn !== asNow() && state.here.some((page) => page.write) && waited < DRAW_MS; waited += 250) await new Promise((done) => setTimeout(done, 250));
      const drawn = edits.drawn() ?? reject("No page has drawn this picture yet. Ask a person who can edit the file to open it, then look again.", "not-drawn");
      const current = drawn.rev === asNow();
      const says = { current, ...(!current && { note: "This is from before the last change. A page of somebody who can edit the file has to be open to draw it." }) };
      return toolResult({ content: [{ type: "image", data: drawn.data, mimeType: "image/jpeg" }, { type: "text", text: JSON.stringify(says) }], structuredContent: says });
    },
  }),
  edit: tool({
    description: `${EDIT.description} Answers info's picture as it is then.`,
    parameters: EDIT.schema,
    execute: async (ask, { caller }) => {
      const change = editOf(ask as EditAsk, now());
      if (Object.keys(change).length) await commands.as(caller).look(change);
      return tell(now(), { strokes: state.strokes, marks: state.marks, threads: state.threads });
    },
  }),
  touch: tool({
    description: TOUCH.description,
    parameters: TOUCH.schema,
    execute: async (ask, { caller }) => {
      const stroke = touchOf(ask as unknown as TouchAsk, now(), crypto.randomUUID());
      await commands.as(caller).paint([stroke]);
      return { id: stroke.id };
    },
  }),
  untouch: tool({
    description: "Takes off what touch did, or a person's brush, by the ids info lists under touches. missing: ids that are none of these; the rest is done.",
    parameters: { type: "object", properties: { ids: { type: "array", items: { type: "string" } } }, required: ["ids"], additionalProperties: false },
    annotations: { idempotentHint: true },
    execute: async ({ ids }, { caller }) => {
      const not = missing(ids, state.strokes);
      return { ...(await commands.as(caller).unpaint(ids)), ...not };
    },
  }),
  draw: tool({
    description: DRAW.description,
    parameters: DRAW.schema,
    execute: async ({ marks }, { caller }) => {
      const drawn = (marks as unknown as DrawAsk[]).map((mark) => drawnOf(mark, now(), crypto.randomUUID()));
      await commands.as(caller).mark(drawn);
      return { ids: drawn.map(({ id }) => id) };
    },
  }),
  undraw: tool({
    description: "Removes marks by the ids draw answered or info lists under marks. missing: ids that are none of these; the rest is done.",
    parameters: { type: "object", properties: { ids: { type: "array", items: { type: "string" } } }, required: ["ids"], additionalProperties: false },
    annotations: { idempotentHint: true },
    execute: async ({ ids }, { caller }) => {
      const not = missing(ids, state.marks);
      return { ...(await commands.as(caller).unmark(ids)), ...not };
    },
  }),
  comments: tool({
    description: `The open comments, or all with resolved true: where each is on the picture, and its notes, the first one and its answers. ${WHERE}`,
    parameters: { type: "object", properties: { resolved: { type: "boolean" } } },
    annotations: { readOnlyHint: true },
    execute: ({ resolved }) => ({ threads: state.picture ? tellThreads(state.threads.filter((one) => resolved || !one.resolved), now()) : [] }),
  }),
  comment: elsewhere({ resolved: "resolve settles a comment, or opens it again." }, tool({
    description: `Writes a comment on a place of the picture (x and y), or with \`thread\` answers one. ${WHERE} Answers its thread.`,
    parameters: { type: "object", properties: { text: { type: "string" }, thread: { type: "string" }, ...PLACE }, required: ["text"], additionalProperties: false },
    execute: ({ text, thread, x, y, width, height }, { caller }) => {
      if (thread && [x, y, width, height].some((n) => n !== undefined)) return reject("Nothing was written. An answer has no place of its own: send the thread it answers, or the place of a new comment.", "invalid");
      const id = crypto.randomUUID();
      if (thread) return commands.as(caller).reply(thread, id, text, true);
      if (x === undefined || y === undefined) return reject("Say where: x and y, or the thread this answers.", "invalid");
      return commands.as(caller).comment(placeIn({ x, y, width, height }, now()), id, text, true);
    },
  })),
  resolve: elsewhere({ notes: "comment answers a comment, by its thread." }, tool({
    description: "Settles a comment, by its thread: it leaves the picture. resolved false opens it again.",
    parameters: { type: "object", properties: { thread: { type: "string" }, resolved: { type: "boolean" } }, required: ["thread"], additionalProperties: false },
    annotations: { idempotentHint: true },
    execute: ({ thread, resolved }, { caller }) => commands.as(caller).resolve(thread, resolved ?? true),
  })),
}) satisfies StatewireMcp.Tools;
