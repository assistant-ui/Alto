/** A caller can suggest a request. Only the embedding site chooses the actions. */
export interface Screen {
  request: { screen: string; input: unknown };
  allow?: readonly string[];
}

function name(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && !Object.hasOwn(Object.prototype, value);
}

/** Validate both ends. A website can send its own hello without using the shell. */
export function isScreen(value: unknown): value is Screen {
  if (!value || typeof value !== "object" || !("request" in value) || !Object.hasOwn(value, "request")) return false;
  const { request } = value;
  if (!request || typeof request !== "object" || !("screen" in request)) return false;
  if (!Object.hasOwn(request, "screen") || !name(request.screen) || !Object.hasOwn(request, "input")) return false;
  if (!("allow" in value)) return true;
  return Object.hasOwn(value, "allow") && (value.allow === undefined || (Array.isArray(value.allow) && value.allow.every(name)));
}
