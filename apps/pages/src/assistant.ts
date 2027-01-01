// Alto's assistant reads and edits the page through the editor. Each change is marked until accepted and can be undone.
import type { LiveWorkerProfile } from "@alto-os/sdk";
import { tooling, WHOLE, type Change, type OwnTool } from "alto-ui/assistant";
import { missingIn, strayField } from "alto-ui/agent-blocks";
import { notDone } from "alto-ui/as-seen";
import { apart, fileLines, losing } from "alto-ui/gone";
import { apply, fileRevs, gridRows, mediaOf, metadataOf, readEdit, revOf, revsOf, sandboxFiles, tableRows, unreadIn, type Block, type Comment, type Edit, type Page, type PageLook } from "../shared/doc";
import { toMarkdown } from "../shared/inline";
import { EDIT, READ } from "../shared/tools";
import { cut } from "../../../packages/protocol/src/cut";
import type { Editor } from "./editor";

/**
 * What the assistant works on, as the page has it now: main.tsx's Sheet says, each time it draws. `at`: the blocks the
 * person has selected, or the one their caret is in (`caret`). `members`: who the page is shared with.
 */
export type Desk = { page: Page & { comments: Comment[] }; editor: Editor | undefined; canEdit: boolean; at: string[]; caret: boolean; members?: LiveWorkerProfile[] };

/** A long page's blocks are cut to this at most, and further where there are many: read gives the ones it needs whole. */
const SHORT = 160;
/** What a page's blocks may take where they come cut, and what each takes beside its words, in characters. */
const CUT = WHOLE * 0.8;
const AROUND = 80;

/** How to write on a page well, for whoever is told of its tools. */
export const WRITING = `- Write long things a few blocks at a time, so that they can watch the page grow. A new block needs an id of its own, and goes last unless place says where: after what they selected, or where it belongs.
- Give a page with no title one when you write it. A heading is a block of its own, never "#" in a text block.`;

/** What tags somebody on a page, whatever their name has in it. */
export const tagOf = ({ id, name }: { id: string; name: string }) => toMarkdown([{ text: `@${name}`, marks: 0, href: `person:${id}` }]);

/** The page as the editor has it now, which is ahead of what the file last said by what was just typed or edited. */
export function pageOf(desk: Desk): Page {
  const blocks = desk.editor?.held ?? desk.page.order.map((id) => desk.page.blocks[id]!);
  return { ...desk.page, blocks: Object.fromEntries(blocks.map((b) => [b.id, b])), order: blocks.map((b) => b.id) };
}
const blocksOf = (page: Page): Block[] => page.order.map((id) => page.blocks[id]!);

/** A long page's blocks, to find the ones to read by: those whose text is cut, with … at its end, have no rev. */
function cutShort(blocks: Block[]): object[] {
  const most = Math.max(8, Math.min(SHORT, Math.floor(CUT / blocks.length) - AROUND));
  return blocks.map((b) => (b.text.length > most ? { ...b, text: `${cut(b.text, most)}…` } : { ...b, rev: revOf(b) }));
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** What an edit does, in a line: "Add 3 blocks, change 1 block and rename the page". */
function saidOf(edit: Edit, before: Page): string {
  const put = edit.put ?? [];
  const added = put.filter((b) => !before.blocks[b.id]).length;
  const removed = (edit.remove ?? []).filter((id) => before.blocks[id]).length;
  const moved = (edit.place ?? []).filter((p) => before.blocks[p.id]).length;
  const all = [
    added > 0 && `add ${count(added, "block")}`,
    put.length > added && `change ${count(put.length - added, "block")}`,
    removed > 0 && `remove ${count(removed, "block")}`,
    moved > 0 && `move ${count(moved, "block")}`,
    edit.files !== undefined && `change ${count(Object.keys(edit.files).length, "file")}`,
    edit.title !== undefined && "rename the page",
    edit.icon !== undefined && (edit.icon ? "set its icon" : "take its icon away"),
    edit.cover !== undefined && (edit.cover ? "set its cover" : "take its cover away"),
    edit.tags !== undefined && (edit.tags.length ? "change the page's tags" : "remove all tags"),
    edit.skill !== undefined && (edit.skill === null ? "make it an ordinary page" : before.skill === null ? "make the page a skill" : "change when to use the skill"),
    edit.details !== undefined && (edit.details ? "show the page's details" : "hide the page's details"),
    edit.look !== undefined && "change how the page looks",
    (edit.pinned !== undefined || edit.parent !== undefined || edit.coverMotion !== undefined) && "change how the page is kept",
  ].filter((said): said is string => !!said);
  const line = all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : (all[0] ?? "change nothing");
  return line[0]!.toUpperCase() + line.slice(1);
}

/** An edit it sent, over the page as it is now: it reads what is there first, so nothing of it is laid together with an older one. */
function ownEdit(input: unknown, page: Page): Edit {
  const edit = readEdit(input, page);
  const stray = strayField(input as Edit, edit, EDIT.parameters.properties);
  if (stray) throw new Error(stray);
  return edit;
}

/** `loses` has to be said of each: false for a setting, which is as easily set back. */
type Asked = Required<Pick<Change, "lines" | "loses">>;
/** A line about something beside the blocks, where it changes. What stands for none must read as no value can. */
const line = ([was, now]: [string, string], loses: boolean): Asked => ({ lines: was === now ? [] : [{ was, now }], loses });
/** Each thing of a page's look in words, and what the plain one is called. */
const LOOK: { [K in keyof Required<PageLook>]: [name: string, plain: string] } = { font: ["Font", "plain"], spacing: ["Spacing", "plain"], paper: ["Paper", "plain"], numbers: ["Numbered headings", "no"], center: ["Centered title", "no"] };
const worn = (key: keyof PageLook, value: string | true | undefined) => `${LOOK[key][0]}: ${value === true ? "yes" : (value ?? LOOK[key][1])}`;

const asKept = (text: string) => text;
const filesIn = (text: string) => sandboxFiles(text).flatMap((file) => [file.path, file.text]).join("\n");
/** The words of each kind of block as the person reads them, a line each: a table's rows, a grid's boxes and a sandbox's files with their code, a file's name. */
const WORDS: Record<Block["kind"], (text: string) => string> = {
  text: asKept,
  h1: asKept,
  h2: asKept,
  h3: asKept,
  bullet: asKept,
  number: asKept,
  todo: asKept,
  quote: asKept,
  callout: asKept,
  code: asKept,
  math: asKept,
  app: asKept,
  example: asKept,
  divider: asKept,
  sandbox: filesIn,
  grid: (text) => gridRows(text).flat().flatMap(({ name, html }) => [name, html.trimStart().startsWith("[") ? filesIn(html) : html]).join("\n"),
  media: (text) => mediaOf(text).name,
  table: (text) => tableRows(text).map((row) => row.join(" | ")).join("\n"),
};
function wordsIn({ kind, text }: Block): string {
  try {
    return WORDS[kind](text);
  } catch {
    // What can't be read is said as it is kept.
    return text;
  }
}

/** What the person is asked about each thing an edit can change, by the page before and `after` it: all of Edit's keys, so that none goes through unsaid. */
const ASKED: { [K in keyof Required<Edit>]: (to: Required<Edit>[K], before: Page, after: Page) => Asked } = {
  title: (_, before, after) => line([before.title, after.title], losing(before.title, after.title)),
  icon: (_, ...pages) => line(both(pages, ({ icon }) => (icon ? `Icon: ${icon}` : "No icon")), false),
  cover: (_, ...pages) => line(both(pages, ({ cover }) => (cover ? `Cover: ${cover}` : "No cover")), false),
  coverMotion: (_, ...pages) => line(both(pages, ({ coverMotion }) => `Moving cover: ${coverMotion ? "yes" : "no"}`), false),
  pinned: (_, ...pages) => line(both(pages, ({ pinned }) => (pinned ? "Pinned" : "Not pinned")), false),
  // An id says nothing of which page that is, and nobody can read off the page which one it was under.
  parent: (_, ...pages) => line(both(pages, ({ parent }) => (parent ? `Subpage of: ${parent}` : "Not a subpage")), !!pages[0].parent && pages[0].parent !== pages[1].parent),
  details: (_, ...pages) => line(both(pages, ({ details }) => `Details: ${details ? "shown" : "hidden"}`), false),
  look: (to, before, after) => ({ lines: (Object.keys(to) as (keyof PageLook)[]).flatMap((key) => line([worn(key, before.look?.[key]), worn(key, after.look[key])], false).lines), loses: false }),
  tags: (_, ...pages) => line(both(pages, ({ tags }) => (tags.length ? `Tags: ${tags.map((tag) => JSON.stringify(tag)).join(", ")}` : "No tags")), pages[0].tags.some((tag) => !pages[1].tags.includes(tag))),
  skill: (_, ...pages) => line(both(pages, ({ skill }) => (skill === null ? "Not a skill" : `Skill: ${skill}`)), losing(pages[0].skill ?? undefined, pages[1].skill ?? undefined)),
  put: (to, { blocks }, after) => {
    const all = to.map(({ id }) => ({ was: blocks[id], now: after.blocks[id] }));
    return {
      lines: all.flatMap(({ was, now }) => {
        const [had, has] = [was && wordsIn(was), now && wordsIn(now)];
        return had === has ? [{ was: had, now: has }] : apart(had, has);
      }),
      loses: all.some(({ was, now }) => losing(was?.text, now?.text)),
    };
  },
  place: () => ({ lines: [], loses: false }),
  remove: (to, { blocks }) => {
    const gone = to.flatMap((id) => blocks[id] ?? []);
    return { lines: gone.map((b) => ({ was: wordsIn(b) })), loses: gone.length > 0 };
  },
  files: (to, { files }, after) => {
    const all = Object.keys(to).filter((path) => files[path] !== after.files[path]);
    return { lines: all.flatMap((path) => fileLines(path, files[path], after.files[path])), loses: all.some((path) => losing(files[path], after.files[path])) };
  },
  // Not in an edit of its own (ownEdit).
  from: () => ({ lines: [], loses: false }),
  undoes: () => ({ lines: [], loses: false }),
  words: () => ({ lines: [], loses: false }),
  filesFrom: () => ({ lines: [], loses: false }),
  titleFrom: () => ({ lines: [], loses: false }),
  pageFrom: () => ({ lines: [], loses: false }),
};
const both = ([before, after]: [Page, Page], said: (page: Page) => string): [string, string] => [said(before), said(after)];

/** What an edit it sent would do, for the person to be asked: nothing of one that will be refused. */
function changeIn(input: unknown, before: Page): Change | undefined {
  let edit: Edit;
  try {
    edit = ownEdit(input, before);
    if (unreadIn(before, edit, input).length) return undefined;
  } catch {
    return undefined;
  }
  try {
    return changeOf(edit, before);
  } catch {
    // Nothing goes through unasked because it couldn't be said.
    return { title: saidOf(edit, before), loses: true };
  }
}
/** An edit as the person is asked about it. */
function changeOf(edit: Edit, before: Page): Change {
  const after = structuredClone(before);
  apply(after, edit);
  const asked = (Object.keys(ASKED) as (keyof Edit)[]).flatMap(<K extends keyof Edit>(key: K) => (edit[key] === undefined ? [] : [ASKED[key](edit[key] as Required<Edit>[K], before, after)]));
  return {
    title: saidOf(edit, before),
    lines: asked.flatMap(({ lines }) => lines).filter(({ was, now }) => was || now),
    loses: asked.some(({ loses }) => loses),
  };
}

/** Whether a reading names something: only that is in its answer then, not the whole page. */
export const isPart = ({ ids, files, comments }: { ids?: unknown; files?: unknown; comments?: unknown }): boolean => Array.isArray(ids) || Array.isArray(files) || comments === true;

/** The page's tools for the model: who can't change the page gets none that does. */
export function toolsOf(desk: () => Desk): OwnTool[] {
  const tool = tooling("Ask for less: read takes the blocks (ids) and files (files) to give, and leaves the comments out with comments: false.");
  const read = tool({
    name: "read",
    description: `${READ.description} As the page is now, after your own edits.`,
    inputSchema: {
      type: "object",
      properties: {
        ids: { type: "array", items: { type: "string" }, description: "Only these blocks, and no files but the ones named." },
        files: { type: "array", items: { type: "string" }, description: "Only these files, by path, and no blocks but the ones named." },
        comments: { type: "boolean", description: "true: the comments too. With ids, only the threads about those blocks, or with no id in it ([]) those about no block; else all of them. false: no comments. Without it, a read that names blocks or files has none. A read that names nothing gives the whole page, with its comments unless this is false." },
      },
      additionalProperties: false,
    },
    act: ({ ids, files, comments }: { ids?: unknown; files?: unknown; comments?: unknown }) => {
      const page = pageOf(desk());
      const named = isPart({ ids, files, comments });
      const has = (list: unknown, one: string) => (Array.isArray(list) ? list.includes(one) : !named);
      const threads = desk().page.comments;
      /** Whether a comment's thread is about one of `ids`, or with none in it about no block there is. */
      const asked = (c: Comment) => {
        const block = (c.parent ? threads.find((one) => one.id === c.parent) : c)?.block ?? "";
        return !Array.isArray(ids) || (ids.length ? ids.includes(block) : !page.blocks[block]);
      };
      const read = Object.fromEntries(Object.entries(page.files).filter(([path]) => has(files, path)));
      const answer = {
        ...metadataOf(page),
        blocks: blocksOf(page).filter((b) => has(ids, b.id)).map((b) => ({ ...b, rev: revOf(b) })),
        files: read,
        fileRevs: fileRevs(read),
        ...((comments === true || (comments !== false && !named)) && { comments: threads.filter(asked) }),
      };
      if (!named && JSON.stringify(answer).length > WHOLE)
        return { ...metadataOf(page), blocks: cutShort(blocksOf(page)), files: Object.keys(page.files), long: "The page is long, so each block's text is cut short here, with … at its end and no rev, files has only their paths, and the comments are left out. Read the blocks (ids) and files (files) you need whole." };
      return answer;
    },
  });
  const edit = tool({
    name: "edit",
    description: EDIT.description,
    inputSchema: EDIT.parameters,
    change: (input: unknown) => changeIn(input, pageOf(desk())),
    act: async (input: unknown, turn) => {
      await desk().editor?.composed();
      const { editor, canEdit } = desk();
      const before = pageOf(desk());
      if (!canEdit || !editor) throw new Error("Only the page's owner and its editors change it.");
      const edit = ownEdit(input, before);
      // The person may have written there since it read.
      const unread = unreadIn(before, edit, input);
      if (unread.length) throw new Error(notDone(...unread));
      editor.edit(edit, before, { turn });
      const after = Object.fromEntries(editor.held.map((b) => [b.id, b]));
      return { blocks: editor.held.length, ...missingIn(before.blocks, edit), ...revsOf({ blocks: after, files: { ...before.files, ...edit.files } as Record<string, string> }, { put: edit.put, files: Object.fromEntries(Object.entries(edit.files ?? {}).filter(([, text]) => text !== null)) }) };
    },
  });
  return desk().canEdit ? [read, edit] : [read];
}
