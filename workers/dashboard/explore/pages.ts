// The pages anyone may read, by path: Explore, the docs, Alto for Mac (AltoForMac.tsx), the privacy policy and the terms (legal.ts). One list for the
// code that draws them (Explore.tsx: as pages of the shell, ../src/pages/Explore.tsx, and as the landing page's own for
// whoever may not have the shell) and the worker that serves them (../worker.ts shellFile). Each is a reserved handle, so
// no file's address is at any of them.
export const PAGES = { "/explore": "explore", "/docs": "docs", "/mac": "mac", "/privacy": "privacy", "/terms": "terms" } as const;
export type Page = (typeof PAGES)[keyof typeof PAGES];

/** A page that is a text of ours (legal.ts). */
export const isLegal = (page: Page | undefined): page is "privacy" | "terms" => page === "privacy" || page === "terms";

/** The page of the docs a path names: /docs/<slug>. */
export const docAt = (pathname: string): string | undefined => /^\/docs\/([\w-]+)\/?$/i.exec(pathname)?.[1]!.toLowerCase();

/** The page at a path, if it is one, in any case, with or without a slash at its end. */
export const pageAt = (pathname: string): Page | undefined => (docAt(pathname) ? "docs" : PAGES[pathname.replace(/(?<=.)\/$/, "").toLowerCase() as keyof typeof PAGES]);

/**
 * Where the build has a path's page with its words in it (words.ts), under /explore/: "privacy", "docs", "docs/spec".
 * Explore's is its list, "apps". Undefined for a path that is no page.
 */
export function wordsAt(pathname: string): string | undefined {
  const page = pageAt(pathname);
  const doc = docAt(pathname);
  return page === "explore" ? "apps" : doc ? `docs/${doc}` : page;
}
