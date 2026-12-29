// The Share sheet's one link control (src/files/sharing/share-sheet.tsx) over a file's links (workers/cloud/files/sharing/acl.ts). A file
// can hold several live links at once (apps' own alto.share() keeps a standing one per role), so the sheet shows
// the broadest live one and changes only what the choice needs: viewer links stay live under "can edit".

import type { GrantRole } from "../../lib/live-workers/model";

/** "none": only people added; else anyone with the link joins with that role. */
export type LinkAccess = "none" | GrantRole;

export interface ShareLinkRow {
  id: string;
  role: GrantRole;
  at: number;
  expiresAt: number | null;
  state: "live" | "revoked" | "expired";
  key?: string;
}

const live = (links: ShareLinkRow[]) => links.filter((l) => l.state === "live");

/** What the control shows: "editor" with a live editor link, else "viewer" with a live viewer link, else "none". */
export function linkAccess(links: ShareLinkRow[]): LinkAccess {
  const roles = new Set(live(links).map((l) => l.role));
  return roles.has("editor") ? "editor" : roles.has("viewer") ? "viewer" : "none";
}

/** The link "Copy invite link" copies for an access: the newest live one of its role that has a key to copy. */
export function linkToCopy(links: ShareLinkRow[], access: LinkAccess): ShareLinkRow | undefined {
  if (access === "none") return undefined;
  return live(links)
    .filter((l) => l.role === access && l.key)
    .sort((a, b) => b.at - a.at)[0];
}

/**
 * What choosing `next` does: the live links to revoke, and the role of a link to make when none of it is live.
 * "none" revokes every live link (people already added keep their role); "viewer" revokes the editor links;
 * "editor" revokes nothing, since a viewer link gives less than the choice says.
 */
export function accessChange(links: ShareLinkRow[], next: LinkAccess): { revoke: string[]; make?: GrantRole } {
  const now = live(links);
  const revoke = now.filter((l) => next === "none" || (next === "viewer" && l.role === "editor")).map((l) => l.id);
  const make = next !== "none" && !now.some((l) => l.role === next) ? next : undefined;
  return { revoke, ...(make ? { make } : {}) };
}

/** The person's initials for their avatar: "Ada Lovelace" → "AL", "ada" → "A". */
export function initials(name: string): string {
  const words = name.replace(/^@/, "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  const first = [...words[0]][0] ?? "";
  const last = words.length > 1 ? ([...words[words.length - 1]][0] ?? "") : "";
  return (first + last).toUpperCase();
}
