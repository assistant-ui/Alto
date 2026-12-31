/** The site chooses actions for this page. The tools it offers the app are independent. */
export interface EmbedActions {
  path: string;
  actions: readonly string[];
  tools: readonly string[];
}

/** An exact app pathname, without an origin, traversal, query, fragment or sandbox route. */
export function isPagePath(path: unknown): path is string {
  return (
    typeof path === "string" && /^\/(?!\/|__alto(?:\/|$))[^\\?#\s]{0,255}$/.test(path) && new URL(path, "https://app.invalid").pathname === path
  );
}

export function isActionNames(names: unknown): names is readonly string[] {
  return Array.isArray(names) && [...names].every((name) => typeof name === "string" && name.trim() && !Object.hasOwn(Object.prototype, name));
}
