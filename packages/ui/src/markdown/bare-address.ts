// Wide punctuation ends an address even without a space after it. Any other can be inside one, as in it’s, a…b or القدس،_فلسطين.
const WIDE = "、。，．：；！？（）［］｛｝「」『』【】〈〉《》〔〕";
// As the parser has it, * _ and ~ don't end an address either.
const TRAILING = /[\p{Terminal_Punctuation}…*_~]/u;
const PAIRS = ["()", "[]", "{}", "“”", "‘’", "«»"];
const CJK = /^[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

/**
 * How much of `address`, read to the next space, is one: up to its last character that isn't punctuation, or the closing
 * mark of a pair in it. A mark of a pair without its other half, or a " or ' (not in ?q="한국"), ends it right before a Chinese, Japanese or Korean letter.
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

type Node = { type: string; value?: string; url?: string; children?: Node[]; position?: { start: { offset?: number }; end: { offset?: number } } };

const wordsOf = (nodes: Node[]): string => nodes.map(({ value, children }) => value ?? wordsOf(children ?? [])).join("");

/** The text of a bare link: all there is of it, where `<…>` and `[…](…)` are longer. One that the reader finds late has no position. */
function bareText({ type, children, position: at }: Node): string {
  const text = (type === "link" && children?.length === 1 && children[0]!.type === "text" && children[0]!.value) || "";
  return !at || at.end.offset! - at.start.offset! === text.length ? text : "";
}

/** How much of `after`, which starts with a ], can belong to `address`: up to a space, a < or a ] that closes none of its brackets. */
function closing(address: string, after: string): string {
  const run = /^[^\s<]*/.exec(after)![0];
  // A ] before any [ closes nothing, and takes nothing from a later one.
  let open = 0;
  for (const mark of address) {
    if (mark === "[") open++;
    else if (mark === "]" && open) open--;
  }
  for (let i = 0; i < run.length; i++) {
    if (run[i] === "[") open++;
    else if (run[i] === "]" && --open < 0) return run.slice(0, i);
  }
  return run;
}

/** The reader ends an address before a last ]: one that closes a pair in it goes back into its link. */
function rejoin(nodes: Node[]): Node[] {
  const out: Node[] = [];
  for (const node of nodes) {
    const link = out.at(-1);
    const text = link && node.type === "text" && node.value?.startsWith("]") ? bareText(link) : "";
    const words = text && text + closing(text, node.value!);
    const more = words.slice(text.length, addressEnd(words));
    if (!link || !more) {
      out.push(node);
      continue;
    }
    out[out.length - 1] = { type: "link", url: `${link.url}${more}`, children: [{ type: "text", value: text + more }] };
    if (more.length < node.value!.length) out.push({ type: "text", value: node.value!.slice(more.length) });
  }
  return out;
}

/** A remark step that ends each bare address there, and reads what came after it again, for the addresses and marks in it. */
export function bareAddresses(this: { parse: (text: string) => unknown }) {
  const read = (text: string): Node[] => {
    const blocks = (this.parse(text) as Node).children!;
    // `[a]:b` alone is a definition, which draws nothing.
    return blocks.every(({ type }) => type === "paragraph") ? blocks.flatMap((block) => rejoin(block.children!)) : [{ type: "text", value: text }];
  };
  const ended = (node: Node): Node[] => {
    const text = bareText(node);
    const end = addressEnd(text);
    if (end < text.length) {
      // Too short to be an address now, it reads as words. Else it is this link up to there: read again, x[a] would lose its last mark.
      const head = read(text.slice(0, end));
      const link: Node = { ...head[0]!, url: node.url!.slice(0, end - text.length), children: [{ type: "text", value: text.slice(0, end) }] };
      const words = text.slice(end);
      const rest = read(words);
      // The marks of one without a position are read already: reading them again must take none.
      const kept = node.position || wordsOf(rest) === words;
      return [...(head[0]?.type === "link" ? [link] : head), ...(kept ? rest.flatMap(ended) : [{ type: "text", value: words }])];
    }
    if (node.children) node.children = rejoin(node.children).flatMap(ended);
    return [node];
  };
  return (tree: { type: string }) => void ended(tree);
}
