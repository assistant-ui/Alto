// The landing page's own pages, by path: Explore, the privacy policy and the terms (legal.ts). One list for the page
// (Explore.tsx), the worker that serves it (../members-only.ts) and pnpm dev (../vite.config.ts). Each is a reserved
// handle, so no file's address is at any of them.
export const PAGES = { "/explore": "explore", "/privacy": "privacy", "/terms": "terms" } as const;
export type Page = (typeof PAGES)[keyof typeof PAGES];

/** A page that is a text of ours (legal.ts). */
export const isLegal = (page: Page | undefined): page is "privacy" | "terms" => page === "privacy" || page === "terms";

/** The page at a path, if it is one, with or without a slash at its end. */
export const pageAt = (pathname: string): Page | undefined => PAGES[pathname.replace(/(?<=.)\/$/, "") as keyof typeof PAGES];
