const NAMES = ["ruby", "rb", "rt", "rp", "rtc"];
const isRuby = (node: Node) => NAMES.includes((node as Element).localName);

/**
 * Takes <ruby> out of `root` and leaves its words, each reading in parentheses after what it is of: 漢(かん). Its own <rp>
 * are these; where it has none they are put there. For what others wrote: Safari can't lay out many of them.
 */
export function plainRuby(root: ParentNode & Node): void {
  for (const rt of root.querySelectorAll("rt")) {
    if (!rt.textContent.trim()) continue;
    if (rt.previousElementSibling?.localName !== "rp") rt.prepend("(");
    if (rt.nextElementSibling?.localName !== "rp") rt.append(")");
  }
  // What they are in is filled anew, from its start: Safari takes longer to put one into a row, the longer the row is.
  const holders = new Set([...root.querySelectorAll(NAMES.join())].map((e) => e.parentNode!).filter((p) => !isRuby(p)));
  for (const holder of holders) {
    const left = [...holder.childNodes].reverse();
    holder.replaceChildren();
    let words = "";
    for (let node = left.pop(); node; node = left.pop()) {
      if (isRuby(node)) for (const child of [...node.childNodes].reverse()) left.push(child);
      else if (node.nodeType === Node.TEXT_NODE) words += (node as Text).data;
      else {
        if (words) holder.append(words);
        words = "";
        holder.append(node);
      }
    }
    if (words) holder.append(words);
  }
}
