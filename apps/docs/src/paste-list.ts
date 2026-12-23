import { MAX, type Block, type Edit } from "../backend/src/doc";

/** A Markdown heading and a flat list (bullets, checkboxes or numbers), as copied from Shortcuts. Other pastes stay with the editor. */
export function pasteList(text: string, blocks: Block[], target: string): Edit | undefined {
  const index = blocks.findIndex((block) => block.id === target);
  if (blocks.length && (index < 0 || blocks[index]?.type !== "paragraph" || blocks[index]?.text)) return;
  const [heading, space, ...lines] = text.trim().split(/\r?\n/);
  if (lines.length >= MAX.blocks || !heading?.startsWith("# ") || !heading.slice(2).trim() || space !== "" || !lines.length) return;
  const put: Block[] = [{ id: crypto.randomUUID(), type: "h1", text: heading.slice(2) }];
  for (const line of lines) {
    const match = /^(?:- (?:\[([ xX])\] )?|(\d+)\. )(.+)$/.exec(line);
    if (!match) return;
    const [, check, number, text] = match;
    const type =
      number !== undefined
        ? { type: "numbered" as const }
        : check === undefined
          ? { type: "bullet" as const }
          : { type: "check" as const, checked: check !== " " };
    put.push({ id: crypto.randomUUID(), text, ...type });
  }
  // Insert before the empty paragraph. A concurrent edit to that paragraph can't be overwritten.
  const before = blocks[index - 1]?.id ?? null;
  return { put, place: put.map((block, i) => ({ id: block.id, after: put[i - 1]?.id ?? before })) };
}
