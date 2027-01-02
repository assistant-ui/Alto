import { withoutBom } from "../../shared/bom";
import { MAX, type Block } from "../shared/doc";

const HEADINGS = { "#": "h1", "##": "h2", "###": "h3" } as const;
const BLANK_LINE = /^[ \t]*$/;

/**
 * The blocks of a pasted Markdown list, with the heading over it if it has one. Only where all of the text is that, so
 * nothing of it goes. `above`: the type of the block it is pasted under.
 */
export function pasteList(text: string, above?: Block["type"]): Block[] | undefined {
  // A list cut off here is still over the limit without the blank lines that go below.
  const items = withoutBom(text).split(/\r\n?|[\n\u2028\u2029]/, MAX.blocks + 3);
  const heading = /^ {0,3}(#{1,3})[ \t]+(.*)$/.exec(items[0]!);
  if (heading) {
    const closing = /(?:^|[ \t])#+[ \t]*$/.exec(heading[2]!);
    if (closing) heading[2] = heading[2]!.slice(0, closing.index).trimEnd();
    if (!heading[2]?.trim()) return;
    items.shift();
    if (items[0]?.match(BLANK_LINE)) items.shift();
  }
  // The line break that ends the last line is no blank line.
  if (items.at(-1) === "") items.pop();
  if (items.at(-1)?.match(BLANK_LINE)) items.pop();
  if (!items.length) return;

  const list: Block[] = [];
  for (const line of items) {
    const match = /^(?:-(?:[ \t]{1,4}\[([\p{Zs}\txX])\])?|(\d+)\.)[ \t](.*)$/u.exec(line);
    if (!match) return;
    const [, check, number, words] = match;
    if (!words?.trim()) return;
    const type = number ? "numbered" : check === undefined ? "bullet" : "check";
    // The editor numbers consecutive blocks itself, on from the ones above. Leave other numbering intact as plain text.
    if (number && (number !== String(list.length + 1) || (!heading && above === "numbered"))) return;
    if (list[0] && list[0].type !== type) return;
    list.push({ id: crypto.randomUUID(), type, text: words, ...(check?.toLowerCase() === "x" && { checked: true }) });
  }
  return heading ? [{ id: crypto.randomUUID(), type: HEADINGS[heading[1] as keyof typeof HEADINGS], text: heading[2]! }, ...list] : list;
}
