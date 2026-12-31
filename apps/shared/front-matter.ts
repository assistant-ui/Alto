/** A line that starts with a key, which may have spaces. In "1. Plan: ship" that is a list's number, not one. */
const KEY = String.raw`(?!\d+[.)]\s)["'$@_\p{L}\p{N}].*:(?!\S)`;
/** Lines of YAML between two lines of dashes at the very top, from a key on: a rule there, with words under it, is none. */
const FACTS = new RegExp(String.raw`^\uFEFF?---[ \t]*\r?\n(?=(?:#.*\r?\n)*${KEY})((?:(?:[ \t]*\r?\n)*(?:(?=${KEY})|#|-(?!\S)|[\]}]|[ \t]+\S).*\r?\n)+)---[ \t]*(?:\r?\n|$)`, "u");

/** Where they end: 0 where there are none. */
export const factsEnd = (markdown: string) => FACTS.exec(markdown)?.[0].length ?? 0;

/** The facts some Markdown files start with are data: shown as such, not as a heading. */
export const factsAsCode = (markdown: string) => markdown.replace(FACTS, "``````yaml\n$1``````\n\n");
