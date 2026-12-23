// The pages anyone may read, by path: Explore, the privacy policy and the terms (legal.ts). One list for the code that
// draws them (Explore.tsx: as pages of the shell, ../src/pages/Explore.tsx, and as the landing page's own for whoever
// may not have the shell) and the worker that serves them (../worker.ts shellFile). Each is a reserved handle, so no
// file's address is at any of them.
export const PAGES = { "/explore": "explore", "/privacy": "privacy", "/terms": "terms" } as const;
export type Page = (typeof PAGES)[keyof typeof PAGES];

/** A page that is a text of ours (legal.ts). */
export const isLegal = (page: Page | undefined): page is "privacy" | "terms" => page === "privacy" || page === "terms";

/** The page at a path, if it is one, in any case, with or without a slash at its end. */
export const pageAt = (pathname: string): Page | undefined => PAGES[pathname.replace(/(?<=.)\/$/, "").toLowerCase() as keyof typeof PAGES];
