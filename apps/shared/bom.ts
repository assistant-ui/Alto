/** The text without one leading byte order mark, which a document's title and rendering ignore. */
export const withoutBom = (source: string) => source.replace(/^\uFEFF/, "");
