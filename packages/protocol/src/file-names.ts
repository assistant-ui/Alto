// When two names of files or folders are one name. One rule for the cloud's file tree (workers/cloud/files/drive/tree.ts),
// which keeps names unique within a folder and reads addresses by it, and for the shell, where it makes or compares
// such a name. Community tells people's and agents' names apart by it too: who a mention notifies, and which name an agent
// may take (nameKey). The command line is packed alone and holds a copy (packages/cli/src/drive.ts): change it with this.
//
// The same text can be written composed ("é" as one character, NFC) or decomposed ("e" and an accent, NFD), and looks
// the same either way. Keyboards give the first; macOS hands out the names of files on its disk in the second, Korean
// and accented ones among them. So a name is kept composed, and compared in that form whatever form it came or was kept
// in.

/** A name in the form Alto keeps it in: composed (NFC). Nothing else about it changes. */
export const keptForm = (name: string): string => name.normalize("NFC");

/** A name without halves of a character, as one cut at its most can end or begin with: half an emoji can't be sent in an address. */
export const wholeCharacters = (name: string): string => name.replace(/\p{Cs}/gu, "");

/** What a name is told from another by: case doesn't count, and neither does the form it is written in. Composed after lowercasing too: the lowercase of a composed name isn't always composed. */
export const nameKey = (name: string): string => keptForm(keptForm(name).toLowerCase());

const MAX_NAME = 120;

/** A name as a person may give it: one line, no "/", at most 120 characters, in the form names are kept in. */
export function cleanName(raw: unknown, bad: (message: string) => string): string {
  // No half of an emoji, as a title cut at its most can end in: see freeName.
  const name = typeof raw === "string" ? keptForm(wholeCharacters(raw)).replace(/\s+/g, " ").trim() : "";
  if (!name) return bad("Give it a name.");
  if (name.length > MAX_NAME) return bad(`Names are at most ${MAX_NAME} characters.`);
  // eslint-disable-next-line no-control-regex
  if (/[/\\\u0000-\u001f\u007f]/.test(name)) return bad('Names can\'t have "/" or "\\" in them.');
  if (name === "." || name === "..") return bad(`"${name}" isn't a name.`);
  return name;
}

/** A name to start from that may not be clean (an app's name, a title): cleaned, or the fallback. */
export function baseName(raw: unknown, fallback = "Untitled"): string {
  return cleanName(typeof raw === "string" ? keptForm(raw).replace(/[/\\]/g, "-").slice(0, MAX_NAME) : raw, () => fallback);
}

/** The first of "base", "base (2)", "base (3)", … that `taken` (names by `nameKey`) doesn't hold. "Plan (2)" counts on from "Plan". */
export function freeName(base: string, taken: { has(name: string): boolean }): string {
  if (!taken.has(nameKey(base))) return base;
  const stem = base.replace(/ \(\d+\)$/, "") || base;
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`;
    // Never half an emoji: SQLite would store it as U+FFFD, and two such names as one.
    const name = wholeCharacters(stem.slice(0, MAX_NAME - suffix.length)).trimEnd() + suffix;
    if (!taken.has(nameKey(name))) return name;
  }
}
