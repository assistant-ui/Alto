// Where a bare address (https://…, www.…) ends. GitHub reads one to the next space, but Japanese and Chinese write none after
// it, and Korean writes its particle right after a bracket. Arabic and Urdu marks, closing quotes and ellipses can occur
// inside a path, so only a trailing run of them ends an address.

const MARKS = /[、。，．：；！？（）［］｛｝「」『』【】〈〉《》〔〕]|(?<![،؛؟۔»”…])[،؛؟۔»”…]+$|[()](?=([\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])?)/gu;

/** Length before a wide mark, trailing punctuation or an unmatched `)` followed by a CJK letter. */
export function addressEnd(address: string): number {
  let open = 0;
  for (const { 0: mark, 1: letter, index } of address.matchAll(MARKS)) {
    if (mark === "(") open++;
    else if (mark !== ")") return index;
    else if (open) open--;
    else if (letter) return index;
  }
  return address.length;
}

type Node = { type: string; value?: string; children?: Node[]; position?: { start: { offset?: number }; end: { offset?: number } } };

/** A remark step that ends each bare address there, and reads what came after it again, for the addresses and marks in it. */
export function bareAddresses(this: { parse: (text: string) => unknown }) {
  const read = (text: string) => (this.parse(text) as Node).children!.flatMap((block) => block.children ?? []);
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
