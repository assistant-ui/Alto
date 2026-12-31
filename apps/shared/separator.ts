/** Which mark parts the cells of a CSV: the one the first line has most of. */
export function separatorOf(text: string): string {
  const line = text.slice(0, text.search(/[\r\n]|$/));
  return [",", ";", "\t", "|"].map((by) => ({ by, n: line.split(by).length })).sort((a, b) => b.n - a.n)[0]!.by;
}
