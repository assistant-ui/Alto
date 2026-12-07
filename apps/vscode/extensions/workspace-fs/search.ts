// Search in the workspace on this device: what Quick Open and the Search view find in appos-device: folders. The
// workbench searches other schemes only through an extension's providers (extension.ts registers them); this is their
// matching, kept free of `vscode` so the unit tests run it. The workbench applies the include and exclude globs to
// what comes back, and Quick Open ranks the files itself.

/** A text search as the Search view sends it (vscode.TextSearchQuery2). */
export interface TextQuery {
  pattern: string;
  isRegExp?: boolean;
  isCaseSensitive?: boolean;
  isWordMatch?: boolean;
  isMultiline?: boolean;
}

/** A line and a character in it, both from 0, as vscode.Position counts them. */
export interface Position {
  line: number;
  character: number;
}

export interface TextMatch {
  start: Position;
  end: Position;
  /** The lines the match is on, as the Search view shows them, and where the match is in them. */
  preview: string;
  previewStart: Position;
  previewEnd: Position;
}

/** Whether `path` has every character of `pattern` in order, ignoring case and spaces, as Quick Open's fuzzy match does. */
export function fuzzyMatches(pattern: string, path: string): boolean {
  const wanted = pattern.replace(/\s+/g, "").replaceAll("\\", "/").toLowerCase();
  const haystack = path.toLowerCase();
  let at = 0;
  for (const char of wanted) {
    at = haystack.indexOf(char, at) + 1;
    if (!at) return false;
  }
  return true;
}

/** The query as a global regular expression. Throws for a pattern that isn't one, which the Search view shows. */
export function queryRegExp(query: TextQuery): RegExp {
  const source = query.isRegExp ? query.pattern : query.pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(query.isWordMatch ? `\\b(?:${source})\\b` : source, query.isCaseSensitive ? "gm" : "gim");
}

/** A file's text, or undefined for a binary file (one with a NUL byte), which search skips as ripgrep does. */
export function textOf(data: Uint8Array | undefined): string | undefined {
  if (!data) return "";
  return data.includes(0) ? undefined : new TextDecoder().decode(data);
}

/** The query's matches in `text`: within one line each, unless the query is multiline. Empty matches don't count. */
export function findMatches(text: string, query: TextQuery): TextMatch[] {
  const regex = queryRegExp(query);
  const lines = text.split("\n").map((line) => line.replace(/\r$/, ""));
  const matches: TextMatch[] = [];
  const add = (start: Position, end: Position) =>
    matches.push({
      start,
      end,
      preview: lines.slice(start.line, end.line + 1).join("\n"),
      previewStart: { line: 0, character: start.character },
      previewEnd: { line: end.line - start.line, character: end.character },
    });
  if (!query.isMultiline) {
    lines.forEach((line, i) => {
      for (const m of line.matchAll(regex)) if (m[0]) add({ line: i, character: m.index }, { line: i, character: m.index + m[0].length });
    });
    return matches;
  }
  // Offsets in the whole text to lines: each line's start, walked forward as the matches are.
  const starts = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  let line = 0;
  const position = (offset: number): Position => {
    while (line + 1 < starts.length && starts[line + 1] <= offset) line++;
    return { line, character: offset - starts[line] };
  };
  for (const m of text.matchAll(regex)) if (m[0]) add(position(m.index), position(m.index + m[0].length));
  return matches;
}
