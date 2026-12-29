// Handles: what one is, which are reserved, and the one an email suggests. Pure;
// the cloud's Directory (workers/cloud/identity/accounts/handles.ts) and the shell (a file's address, src/pages/path-open.tsx) share it.

export const HANDLE_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])$/;

/** The dashboard's own first path segments, and a few that would mislead. A handle is never one. */
export const RESERVED = new Set(
  (
    "a f s u api app apps accounts account settings dev share shared canvas assets fonts icons voice files file folders " +
    "trash home docs store admin root system appos assistant-ui login logout signin signout sign-in sign-out auth oauth help about " +
    "new open me you everyone support security static public www mail null undefined favicon manifest sw boot cloud mint dbcr explore agents privacy terms legal library chat desktop mac dbat agentbase whats-new"
  ).split(" "),
);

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

/** The handle to start from for an email: its local part, made URL-safe; "user" when nothing usable is left. */
export function handleFrom(email: string | null | undefined): string {
  const local = (email ?? "").split("@")[0]!.split("+")[0]!.toLowerCase();
  const h = local.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28).replace(/-+$/, "");
  return h.length >= 2 && !RESERVED.has(h) ? h : "user";
}
