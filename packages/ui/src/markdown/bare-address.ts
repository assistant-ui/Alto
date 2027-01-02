// Wide punctuation ends an address even without a space after it. Any other can be inside one, as in it’s, a…b or القدس،_فلسطين.
const WIDE = "、。，．：；！？（）［］｛｝「」『』【】〈〉《》〔〕";
const TRAILING = /[\p{Terminal_Punctuation}…]/u;
const PAIRS = ["()", "[]", "{}", "“”", "‘’", "«»"];
const CJK = /^[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

/**
 * How much of `address`, read to the next space, is one: up to its last character that isn't punctuation, or the closing
 * mark of a pair in it. A closing mark it didn't open, or a " or ' (not in ?q="한국"), ends it right before a Chinese, Japanese or Korean letter.
 */
export function addressEnd(address: string): number {
  const open = new Map<string, number>();
  const last = new Map(PAIRS.map((pair) => [pair, address.lastIndexOf(pair[1]!)]));
  let end = 0;
  for (let i = 0; i < address.length; i++) {
    const mark = address[i]!;
    if (WIDE.includes(mark)) break;
    const pair = PAIRS.find((pair) => pair.includes(mark));
    const depth = pair ? (open.get(pair) ?? 0) : 0;
    // „…“ and »…« close with what opens elsewhere, so an opening mark counts only where its closing one follows.
    if (pair && mark === pair[0] && last.get(pair)! > i) open.set(pair, depth + 1);
    else if (depth) {
      open.set(pair!, depth - 1);
      end = i + 1;
    } else if (pair || mark === '"' || mark === "'") {
      if (CJK.test(address.slice(i + 1, i + 3)) && (pair || address[i - 1] !== "=")) break;
    } else if (!TRAILING.test(mark)) end = i + 1;
  }
  return end;
}

type Node = { type: string; value?: string; children?: Node[]; position?: { start: { offset?: number }; end: { offset?: number } } };

/** A remark step that ends each bare address there, and reads what came after it again, for the addresses and marks in it. */
export function bareAddresses(this: { parse: (text: string) => unknown }) {
  const read = (text: string): Node[] => {
    const blocks = (this.parse(text) as Node).children!;
    // `[a]:b` alone is a definition, which draws nothing.
    return blocks.every(({ type }) => type === "paragraph") ? blocks.flatMap((block) => block.children!) : [{ type: "text", value: text }];
  };
  const ended = (node: Node): Node[] => {
    const { type, children, position: at } = node;
    const text = (type === "link" && children?.length === 1 && children[0]!.type === "text" && children[0]!.value) || "";
    const end = addressEnd(text);
    // Its text is all there is of a bare one: `<…>` and `[…](…)` are longer. One that the reader finds late has no position.
    if (end < text.length && (!at || at.end.offset! - at.start.offset! === text.length)) return [...read(text.slice(0, end)), ...read(text.slice(end)).flatMap(ended)];
    if (children) node.children = children.flatMap(ended);
    return [node];
  };
  return (tree: { type: string }) => void ended(tree);
}
