// What an artifact is, for the person looking for it: the library's tabs. Every kind is an HTML document, shown the
// same way; the kind is only how they are sorted. Here too is what a title and an HTML may be, apart
// from host.ts, so the page checks both without the host, before it makes a file for them.
export const KINDS = ["image", "doc", "widget", "slides", "sheet", "data", "site", "app", "game", "video"] as const;
export type Kind = (typeof KINDS)[number];

/** The longest HTML and the longest title, in characters: a request is at most 1 MB. */
export const MAX_CHARS = 500_000;
export const MAX_TITLE = 120;

/** Why something can't be kept, in words for whoever sent it. */
export type Problem = { code: string; message: string };

/** A title as it is kept: on one line, with no space at its ends. */
export const cleanTitle = (title: unknown) => (typeof title === "string" ? title.replace(/\s+/g, " ").trim() : "");

export function titleProblem(title: unknown): Problem | undefined {
  const clean = cleanTitle(title);
  if (!clean) return { code: "empty", message: "Give the artifact a title." };
  if ([...clean].length > MAX_TITLE) return { code: "too-long", message: `A title is at most ${MAX_TITLE} characters.` };
  return undefined;
}

export function htmlProblem(html: unknown): Problem | undefined {
  if (typeof html !== "string" || !html.trim()) return { code: "empty", message: "Send the artifact's HTML." };
  if (html.length > MAX_CHARS) return { code: "too-long", message: `An artifact's HTML is at most ${MAX_CHARS} characters.` };
  return undefined;
}
