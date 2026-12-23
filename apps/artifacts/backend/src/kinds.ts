// What an artifact is, for the person looking for it: the library's tabs. Every kind is an HTML document, shown the
// same way; the kind is only how they are sorted. Apart from host.ts, so the page reads it without the host.
export const KINDS = ["image", "doc", "widget", "slides", "sheet", "data", "site"] as const;
export type Kind = (typeof KINDS)[number];
