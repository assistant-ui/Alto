// How the gallery highlights code, in its Code tab and its Source tab's commands: GitHub's themes, light or dark with
// the page.
export const THEMES = { light: "github-light", dark: "github-dark-dimmed" } as const;

/** The code on the page's own background rather than the theme's (GitHub Dark Dimmed's is a lighter grey), so the
 * only band on it is a highlighted line's. Diffs' CSS for its shadow root (unsafeCSS). */
export const PAGE_BACKGROUND = ":host { --diffs-light-bg: var(--bg); --diffs-dark-bg: var(--bg); }";
