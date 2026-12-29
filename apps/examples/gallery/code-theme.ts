import { preloadHighlighter } from "@pierre/diffs";
import { bundledLanguages } from "./shiki-langs.ts";

// How the gallery highlights code, in its Code tab and its Agent run tab's commands: GitHub's themes, light or dark with
// the page.
export const THEMES = { light: "github-light", dark: "github-dark-dimmed" } as const;

/** The code on the page's own background rather than the theme's (GitHub Dark Dimmed's is a lighter grey), so the
 * only band on it is a highlighted line's. Diffs' CSS for its shadow root (unsafeCSS). */
export const PAGE_BACKGROUND = ":host { --diffs-light-bg: var(--bg); --diffs-dark-bg: var(--bg); }";

/**
 * Loads Shiki, the themes and the grammars of `langs` the build carries (shiki-langs.ts). Diffs draws a file only once
 * these are in, and nothing before that, so code waits on this to never paint blank. Never rejects: a grammar that
 * fails to load leaves its code plain.
 */
export async function loadGrammars(langs: Iterable<string>): Promise<void> {
  const carried = [...langs].filter((lang) => Object.hasOwn(bundledLanguages, lang));
  await preloadHighlighter({ themes: [THEMES.light, THEMES.dark], langs: carried }).catch(() => {});
}
