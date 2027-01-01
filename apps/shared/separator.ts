const MARKS = [",", ";", "\t", "|"];

/** Which mark parts the cells of a CSV: the one the first row has most of. A quoted cell may hold marks and line breaks, which part nothing. */
export function separatorOf(text: string): string {
  const count = MARKS.map(() => 0);
  for (let i = text.startsWith("\uFEFF") ? 1 : 0, start = i; i < text.length && text[i] !== "\r" && text[i] !== "\n"; i++) {
    const mark = MARKS.indexOf(text[i]!);
    if (mark >= 0) count[mark]!++;
    // Which mark parts them isn't known yet, so a quote after any of them begins a cell.
    else if (text[i] === '"' && (i === start || MARKS.includes(text[i - 1]!))) {
      let end = text.indexOf('"', i + 1);
      while (end !== -1 && text[end + 1] === '"') end = text.indexOf('"', end + 2);
      // A quote that is never closed is a letter like others.
      if (end !== -1) i = end;
    }
  }
  return MARKS[count.indexOf(Math.max(...count))]!;
}
