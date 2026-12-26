import { MAX, type Block } from "../backend/src/doc";

/** Only take over a paste when the whole list can be represented as editable blocks. */
export function pasteList(text: string): Block[] | undefined {
  if (!text.startsWith("# ")) return;
  const [heading, blank, ...items] = text.split(/\r?\n/, MAX.blocks + 2);
  if (!heading?.slice(2).trim() || blank !== "" || items.length >= MAX.blocks) return;
  if (items.at(-1) === "") items.pop();
  if (!items.length) return;

  const blocks: Block[] = [{ id: crypto.randomUUID(), type: "h1", text: heading.slice(2) }];
  for (const line of items) {
    const match = /^(?:- (?:\[([ xX])\] )?|(\d+)\. )(.+)$/.exec(line);
    if (!match) return;
    const [, check, number, words] = match;
    if (!words?.trim()) return;
    const type = number ? "numbered" : check === undefined ? "bullet" : "check";
    // The editor numbers consecutive blocks itself. Leave other numbering intact as plain text.
    if (number && number !== String(blocks.length)) return;
    if (blocks[1] && blocks[1].type !== type) return;
    blocks.push({ id: crypto.randomUUID(), type, text: words, ...(check?.toLowerCase() === "x" && { checked: true }) });
  }
  return blocks;
}
