export const FORMAT = "alto-community";

/** The most a community may say, in characters, to be copied: on its way in a copy is kept beside the file. */
export const COPY_CHARS = 32 * 1024 * 1024;
/** The most a copy's parts may be: what is said, and what is around it. */
export const PARTS_CHARS = 2 * COPY_CHARS;

/** The parts of a copy that are lists, in the order they go in: each names only what came before it. */
export const LISTS = ["categories", "channels", "members", "threads", "messages", "pins"] as const;
/** A piece of a copy on its way in: the community itself, or some of one of its lists. */
export type CopyPart = { of: "community" | (typeof LISTS)[number]; items: unknown[] };
