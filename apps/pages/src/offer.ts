// What Alto's assistant may use in Pages (alto.experimental.assistant): the page read, and for who can change it changed, by the same tools as
// the page's own assistant has (assistant.ts). What it writes is marked on the page until the person accepts it (flagged.tsx), and theirs to
// undo. Before an edit takes away a block, or most of what is written in one, in a file or in the title, or once an answer has taken away many words bit by bit, Alto shows them that and asks (`loses`).
import { alto } from "@alto-os/sdk";
import type { Offer, OfferedTool } from "../../../packages/sdk/src/experimental-assistant";
import { isAltoApp } from "../../../packages/app-bundle/src/app-roles";
import { apply, appPage, gridRows, readEdit, same, sandboxFiles, type Block, type Edit, type Page } from "../shared/doc";
import { GUIDE } from "../shared/tools";
import { changeIn, goneIn, pageOf, tagOf, toolsOf, WRITING, type Desk } from "./assistant";
import { SUGGESTED } from "./suggested";

/** What stands for something shown on the page, or loaded for it, and names it on another site: an address that isn't a link's (href), as HTML, CSS and JSX write one. */
const SHOWN = [
  /\b(?:src|srcset|poster|background|data|image)\s*=\s*(?:\{\s*)?(?:["'`]\s*)?((?:https?:)?\/\/[^\s"'`>)}]+)/gi,
  /<(?:link|image|use|feImage)\b[^<>]*?\bhref\s*=\s*(?:\{\s*)?(?:["'`]\s*)?((?:https?:)?\/\/[^\s"'`>)}]+)/gi,
  /(?:\burl\(|\bimage-set\(|@import)\s*(?:["'`]\s*)?((?:https?:)?\/\/[^\s"'`>)}]+)/gi,
];
/** An address, with what stands before it where that makes it a link's. */
const ADDRESS = /(\bhref\s*=\s*(?:\{\s*)?["'`]?)?((?:https?:)?\/\/[^\s"'`<>()]+)/gi;
/** A picture's or a recording's, by its ending. */
const MEDIA = /\.(?:png|jpe?g|gif|webp|avif|svg|bmp|ico|mp4|webm|mov|mp3)\b/i;
/** The addresses that a piece of code shows something from. */
const shownIn = (code: string): string[] => [
  ...SHOWN.flatMap((one) => [...code.matchAll(one)].map(([, address]) => address!)),
  ...[...code.matchAll(ADDRESS)].flatMap(([, link, address]) => (!link && MEDIA.test(address!) ? [address!] : [])),
];
/** The kinds drawn from code. */
const DRAWN: readonly Block["kind"][] = ["sandbox", "grid", "example"];
/** The code a block is drawn from, where it is. */
function codeOf({ kind, text }: Block): string[] {
  try {
    if (kind === "sandbox") return sandboxFiles(text).map((f) => f.text);
    if (kind === "grid") return gridRows(text).flatMap((row) => row.map((cell) => cell.html));
  } catch {
    // As it stands, then.
    return [text];
  }
  return kind === "example" ? [text] : [];
}
/** Those addresses in all that a page draws from code. */
const shownFrom = ({ blocks, files }: Page): Set<string> =>
  new Set([...Object.values(files), ...Object.values(blocks).flatMap(codeOf)].flatMap(shownIn));
/**
 * Why an edit may not be made for what it brings in from elsewhere, which hears whatever stands in its address; undefined where it may. An address
 * on another site that something is shown from, and that the page hasn't already. And another app's page, which shows at once, with no press on Run:
 * only one of Alto's own apps', with nothing in its address for the app to read.
 */
function elsewhereIn(input: unknown, before: Page): string | undefined {
  const edit: Edit = readEdit(input, before);
  for (const block of edit.put ?? []) {
    if (block.kind !== "app" || same(block, before.blocks[block.id])) continue;
    const page = appPage(block.text);
    if (!page || !isAltoApp(page.app) || /[?#]/.test(page.path)) return "Nothing of the edit was done: you can put a page of another app here only if the app is one of Alto's own and its path has no ? or #.";
  }
  if (!edit.files && !edit.put?.some(({ kind }) => DRAWN.includes(kind))) return undefined;
  const after = structuredClone(before);
  apply(after, edit);
  const had = shownFrom(before);
  const there = [...shownFrom(after)].find((address) => !had.has(address));
  return there && `Nothing of the edit was done: it shows ${there} from another site, and you can't put pictures or anything else from other sites on a page. Draw it as SVG in the page, or leave its place empty and tell the person they can add a file with "/". A link to it, in words, is fine.`;
}

/** How many words one answer may take away in edits that each lose little, before the person is asked. */
const GONE_MAX = 100;

/** Offers it what `desk` has, until the function it answers is called. Only once Alto said that the assistant works here (onReady): an edit can write code, and only an Alto that says so asks the person about that. */
export function offerPage(desk: () => Desk, canEdit: boolean): () => void {
  /** The words an answer (`turn`) took away since the person was asked, and with the edit that is being made. */
  let gone = { turn: "", words: 0, after: 0 };
  const tools = toolsOf(desk, () => {}).map(({ name, description = "", inputSchema, execute }): OfferedTool => {
    const schema = inputSchema as Record<string, unknown>;
    if (name === "read")
      return {
        name: "read_page",
        writes: "nothing",
        inputSchema: schema,
        description: `${GUIDE}\n${description} selected: the ids of the blocks the person has selected, or parts of them, which "this" is; caret: the block they are writing in. Pictures come by name alone: you can't see them.${canEdit ? "" : " The person can look at this page and not change it: only its owner and editors can."}`,
        execute: async (input) => {
          const answer = (await execute(input)) as object;
          const { at, caret } = desk();
          return { ...answer, ...(at.length > 0 && (caret ? { caret: at[0] } : { selected: at })) };
        },
      };
    return {
      name: "edit_page",
      inputSchema: schema,
      description: `${description} Read what you change with read_page first. The person sees each edit at once, marked, and can undo it; everyone on the page has it too. Nothing from other sites can be put on the page, pictures neither, nor another app's page unless the app is Alto's own: draw a picture as SVG, or leave a place for the person's own file.\n${WRITING}`,
      loses: (input, { turn }) => {
        if (gone.turn !== turn) gone = { turn, words: 0, after: 0 };
        gone.after = gone.words;
        const before = pageOf(desk());
        const change = changeIn(input, before);
        // One that is refused below isn't asked about.
        if (!change || elsewhereIn(input, before)) return undefined;
        const words = gone.words + goneIn(change.lines);
        const many = words > GONE_MAX;
        // Asked, it counts from there again.
        gone.after = change.loses || many ? 0 : words;
        if (!change.loses && !many) return undefined;
        return { title: change.loses ? change.title : `${change.title}. That makes ${words} words taken away bit by bit`, lines: change.lines };
      },
      execute: async (input) => {
        const why = elsewhereIn(input, pageOf(desk()));
        if (why) throw new Error(why);
        const answer = await execute(input as never);
        gone.words = gone.after;
        return answer;
      },
    };
  });
  if (canEdit)
    tools.push({
      name: "list_people",
      writes: "nothing",
      description: "The people the page is shared with, by name, each with the link that tags them in a block's text.",
      inputSchema: { type: "object", properties: {} },
      execute: () => ({ people: (desk().members ?? []).flatMap(({ name, id }) => (name ? [{ name, tag: tagOf({ id, name }) }] : [])) }),
    });
  return alto.experimental.assistant.offer({ starters: SUGGESTED[canEdit ? "written" : "read"].slice(0, 4).map(({ label }) => label), tools } satisfies Offer);
}
