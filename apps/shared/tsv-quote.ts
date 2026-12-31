/** Whether the quote a tab-separated field begins with is around it: it is literal unless the first unescaped quote after it ends the field. */
export function isQuotedTsvField(text: string, start: number): boolean {
  let end = text.indexOf('"', start + 1);
  while (end !== -1 && text[end + 1] === '"') end = text.indexOf('"', end + 2);
  if (end === -1) return false;
  const next = text[end + 1];
  return next === undefined || next === "\t" || next === "\r" || next === "\n";
}
