import { PAGE_NAMES } from "./shell-pages.ts";

export const HANDLE_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])$/;

/** The dashboard's own first path segments, and a few that would mislead. A handle is never one. */
export const RESERVED = new Set([
  ...PAGE_NAMES,
  ...(
    "s u api app account share shared canvas assets fonts icons voice files file folders home store root system appos assistant-ui " +
    "login logout signin signout sign-in sign-out auth help about new open me you everyone support security static public www mail null undefined favicon manifest sw boot cloud mint legal desktop dbat agentbase mcp"
  ).split(" "),
]);

export class HandleError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(message: string, code: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** A handle as a person typed it: lowercased, "@" off. Throws HandleError bad-handle. */
export function cleanHandle(raw: unknown): string {
  const h = typeof raw === "string" ? raw.trim().replace(/^@/, "").toLowerCase() : "";
  if (!HANDLE_RE.test(h) || h.includes("--")) {
    throw new HandleError("A handle is 2 to 32 letters (a to z), digits or single dashes, and starts and ends with a letter or digit.", "bad-handle");
  }
  if (RESERVED.has(h)) throw new HandleError(`"${h}" is reserved.`, "reserved", 409);
  return h;
}

/** Whether a handle has the form of an account's id: 32 letters and digits. (An id of the other form has a "_", which no handle has.) */
export const likeAnId = (handle: string): boolean => /^[a-z0-9]{32}$/.test(handle);

/**
 * The handle somebody typed to name a person (an invite, a key's member), as cleanHandle has it. Text in the form of an
 * account's id is a handle only with "@" in front, or where `meant` says it can be nothing else. Throws HandleError.
 */
export function typedHandle(raw: unknown, meant = false): string {
  const h = cleanHandle(raw);
  if (likeAnId(h) && !meant && !(raw as string).trim().startsWith("@")) throw new HandleError("Put @ in front of a handle.", "bad-handle");
  return h;
}

/** The handle to start from for an email: its local part, made URL-safe; "user" when nothing usable is left. */
export function handleFrom(email: string | null | undefined): string {
  const local = (email ?? "").split("@")[0]!.split("+")[0]!.toLowerCase();
  const h = local.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28).replace(/-+$/, "");
  return h.length >= 2 && !RESERVED.has(h) ? h : "user";
}
