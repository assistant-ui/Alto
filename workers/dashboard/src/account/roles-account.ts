// The person's OS roles in their Alto account (workers/cloud/roles.ts), for Settings' Roles section: which app holds
// each one. Only Settings changes them; no app can.
import { accountResource } from "./account-resource";
import { personNow } from "./session";
import type { RoleName, RolesState } from "../../../../packages/app-bundle/src/app-roles";

const roles = accountResource<RolesState>("roles");

export const loadRoles = roles.load;

let rereads = false;
/** Calls `fn` as the roles may have changed, on another device too: they are read again, once for everyone, as this tab is shown. */
export function onRolesChanged(fn: () => void): () => void {
  if (!rereads) {
    rereads = true;
    document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void roles.load(true));
  }
  return roles.onChanged(fn);
}

async function put(path: string, body: unknown): Promise<void> {
  await roles.call("repeatable", path, { method: "PUT", body: JSON.stringify(body) }).finally(() => roles.load(true));
}

/** Gives `role` to the app `did`, or with null back to Alto's own. Throws the cloud's refusal. */
export const setRoleHolder = (role: RoleName, did: string | null) => put("", { role, app: did });

/**
 * Tells whether an app holds the AI gateway role, now and as that may have changed, until the function it answers is
 * called. Nobody signed in: none does. While the account can't be read it tells nothing: what it said last stands.
 */
export function watchAiGateway(tell: (held: boolean) => void): () => void {
  let over = false;
  const look = async () => {
    const state = await loadRoles();
    if (!over && (state || personNow() === null)) tell(!!state?.holders["ai-gateway"]);
  };
  const off = onRolesChanged(() => void look());
  void look();
  return () => {
    over = true;
    off();
  };
}
