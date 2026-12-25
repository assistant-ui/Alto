// The person's OS roles in their Alto account (workers/cloud/roles.ts), for Settings' Roles section: which app holds
// each one. Only Settings changes them; no app can.
import { accountResource } from "./account-resource";
import type { RoleName, RolesState } from "./roles";

const roles = accountResource<RolesState>("roles");

export const loadRoles = roles.load;
export const onRolesChanged = roles.onChanged;

async function put(path: string, body: unknown): Promise<void> {
  await roles.call("repeatable", path, { method: "PUT", body: JSON.stringify(body) }).finally(() => roles.load(true));
}

/** Gives `role` to the app `did`, or with null back to Alto's own. Throws the cloud's refusal. */
export const setRoleHolder = (role: RoleName, did: string | null) => put("", { role, app: did });
