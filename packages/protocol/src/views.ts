/** The site chooses actions for this page. The tools it offers the app are independent. */
export interface ViewOptions {
  path: string;
  actions: readonly string[];
  tools: readonly string[];
}

/** An exact app pathname, without an origin, traversal, query, fragment or sandbox route. */
export function isViewPath(path: unknown): path is string {
  return (
    typeof path === "string" && /^\/(?!\/|__alto(?:\/|$))[^\\?#\s]{0,255}$/.test(path) && new URL(path, "https://app.invalid").pathname === path
  );
}

export function isActionNames(names: unknown): names is readonly string[] {
  return Array.isArray(names) && [...names].every((name) => typeof name === "string" && name.trim() && !Object.hasOwn(Object.prototype, name));
}

/** The JSON Schema is for discovery. It doesn't grant a website or an app any authority. */
export interface ViewSchema {
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  actions?: readonly string[];
}

export function isViewRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isViewSchema(value: unknown): value is ViewSchema {
  return (
    isViewRecord(value) &&
    isViewRecord(value.inputSchema) &&
    (value.outputSchema === undefined || isViewRecord(value.outputSchema)) &&
    (value.actions === undefined || isActionNames(value.actions))
  );
}
