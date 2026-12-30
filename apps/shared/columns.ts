/** Markdown tabs advance to the next multiple of four columns. */
export const tabWidth = (column: number) => 4 - (column % 4);

/** The width of a Markdown prefix, including any list markers. */
export function columns(prefix: string) {
  let width = 0;
  for (const char of prefix) width += char === "\t" ? tabWidth(width) : 1;
  return width;
}
