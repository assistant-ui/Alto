/** Lines of YAML between two lines of dashes at the very top, from a key on: a rule there, with words under it, is none. */
const FACTS = /^\uFEFF?---[ \t]*\r?\n(?=(?:#.*\r?\n)*["'$@_\p{L}\p{N}]\S*:(?!\S))((?:(?:[ \t]*\r?\n)*(?:["'$@_\p{L}\p{N}]\S*:(?!\S)|#|-(?!\S)|[\]}]|[ \t]+\S).*\r?\n)+)---[ \t]*(?:\r?\n|$)/u;

/** The facts some Markdown files start with are data: shown as such, not as a heading. */
export const factsAsCode = (markdown: string) => markdown.replace(FACTS, "``````yaml\n$1``````\n\n");
