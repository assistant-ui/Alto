// Search in the workspace on this device: what Quick Open and the Search view find in appos-device: folders. The
// workbench searches other schemes only through an extension's providers (the extension registers them); this is their
// matching, with each folder's include and exclude globs applied before the result limit counts (the workbench can't
// find what a full limit left out), and Quick Open ranks the files itself.

/** A text search as the Search view sends it (vscode.TextSearchQuery2). */
interface TextQuery {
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

interface TextMatch {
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
function queryRegExp(query: TextQuery): RegExp {
  const source = query.isRegExp ? query.pattern : query.pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // u as the editor has it for an open file: without it \p{L} is no letter, and an emoji is two characters.
  return new RegExp(source, query.isCaseSensitive ? "gmu" : "gimu");
}

/** What ends a word for the editor besides its editor.wordSeparators: spaces and line ends. */
const SPACES = " \t\r\n";

/** Whether `text` from `start` to `end` is a whole word, as the editor has it in an open file: each end is at one of `separators`, or is one ("$scope"). */
function isWholeWord(text: string, start: number, end: number, separators: ReadonlySet<string>): boolean {
  const ends = (outside: string | undefined, inside: string) => outside === undefined || separators.has(outside) || separators.has(inside);
  return ends(text[start - 1], text[start]!) && ends(text[end], text[end - 1]!);
}

/** A glob as VS Code writes them (`**`, `*`, `?`, `{a,b}`, `[a-z]`) as a regular expression over a whole relative path. */
function globRegExp(glob: string): RegExp {
  let out = "";
  // Braces open in the glob: a comma inside one is an alternative (the regex's own groups, as for `**/`, aren't braces).
  let braces = 0;
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      const slash = glob[i + 2] === "/";
      out += slash ? "(?:.*/)?" : ".*";
      i += slash ? 2 : 1;
    } else if (c === "*") out += "[^/]*";
    else if (c === "?") out += "[^/]";
    else if (c === "{") {
      braces++;
      out += "(?:";
    } else if (c === "}" && braces) {
      braces--;
      out += ")";
    } else if (c === "," && braces) out += "|";
    else if (c === "[") {
      const end = glob.indexOf("]", i + 1);
      if (end < 0) out += "\\[";
      else {
        const set = glob.slice(i + 1, end).replace(/^!/, "^").replace(/\\/g, "\\\\");
        out += `[${set}]`;
        i = end;
      }
    } else out += c.replace(/[.+^$()|\\]/g, "\\$&");
  }
  return new RegExp(`^${out}$`);
}

/** A glob relative to `base` (an absolute path), or one with its own base (vscode.RelativePattern). */
export type Glob = string | { baseUri: { path: string }; pattern: string };

/**
 * Whether an absolute `path` under the folder `folder` is searched: in an include (if there are any) and in no exclude.
 * A folder that matches matches what's in it, as ripgrep's globs do.
 */
export function inSearch(path: string, folder: string, includes: readonly Glob[], excludes: readonly Glob[]): boolean {
  const matchers = (globs: readonly Glob[]) =>
    globs.map((g) => (typeof g === "string" ? { base: folder, re: globRegExp(g) } : { base: g.baseUri.path.replace(/\/$/, ""), re: globRegExp(g.pattern) }));
  const matches = (ms: ReturnType<typeof matchers>) =>
    ms.some(({ base, re }) => {
      if (!path.startsWith(`${base}/`)) return false;
      const parts = path.slice(base.length + 1).split("/");
      for (let n = 1; n <= parts.length; n++) if (re.test(parts.slice(0, n).join("/"))) return true;
      return false;
    });
  if (includes.length && !matches(matchers(includes))) return false;
  return !matches(matchers(excludes));
}

/** VS Code encoding ids that need more than a dash before their number to be a TextDecoder label. */
const LABELS: Record<string, string> = {
  big5hkscs: "big5-hkscs",
  cp950: "big5",
  eucjp: "euc-jp",
  euckr: "euc-kr",
  iso885916: "iso-8859-16",
  koi8r: "koi8-r",
  koi8u: "koi8-u",
  macroman: "macintosh",
  shiftjis: "shift_jis",
};

/** A TextDecoder for a VS Code encoding id ("utf8", "utf16le", "windows1252", "euckr"), or UTF-8 for one it doesn't know. */
function decoderFor(encoding: string | undefined): TextDecoder {
  for (const label of [encoding, encoding && LABELS[encoding], encoding?.replace(/^([a-z]+)(\d)/, "$1-$2")]) {
    try {
      if (label) return new TextDecoder(label);
    } catch {
      // Not a label TextDecoder knows.
    }
  }
  return new TextDecoder();
}

/**
 * A file's text in `encoding` (VS Code's id; a byte order mark wins), or undefined for a binary file (one with a
 * NUL byte, unless it's UTF-16), which search skips as ripgrep does.
 */
export function textOf(data: Uint8Array | undefined, encoding?: string): string | undefined {
  if (!data) return "";
  const utf8 = data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf;
  const bom = utf8 ? "utf-8" : data[0] === 0xff && data[1] === 0xfe ? "utf-16le" : data[0] === 0xfe && data[1] === 0xff ? "utf-16be" : undefined;
  const decoder = bom ? new TextDecoder(bom) : decoderFor(encoding);
  if (!decoder.encoding.startsWith("utf-16") && data.includes(0)) return undefined;
  return decoder.decode(data);
}

/**
 * The query's matches in `text`: within one line each, unless the query is multiline. Empty matches don't count.
 * `wordSeparators`: the editor's setting of that name, which a whole-word query goes by.
 */
export function findMatches(text: string, query: TextQuery, wordSeparators: string): TextMatch[] {
  const regex = queryRegExp(query);
  const separators = new Set(SPACES + wordSeparators);
  const counts = (m: RegExpExecArray, within: string) => m[0] && (!query.isWordMatch || isWholeWord(within, m.index, m.index + m[0].length, separators));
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
      for (const m of line.matchAll(regex)) if (counts(m, line)) add({ line: i, character: m.index }, { line: i, character: m.index + m[0].length });
    });
    return matches;
  }
  // Each line ends in \n alone, as the editor searches an open file, unless the pattern asks for \r.
  const whole = query.isRegExp && query.pattern.includes("\\r") ? text : lines.join("\n");
  // Offsets in the whole text to lines: each line's start, walked forward as the matches are.
  const starts = [0];
  for (let i = whole.indexOf("\n"); i >= 0; i = whole.indexOf("\n", i + 1)) starts.push(i + 1);
  let line = 0;
  const position = (offset: number): Position => {
    while (line + 1 < starts.length && starts[line + 1] <= offset) line++;
    return { line, character: offset - starts[line] };
  };
  for (const m of whole.matchAll(regex)) if (counts(m, whole)) add(position(m.index), position(m.index + m[0].length));
  return matches;
}
