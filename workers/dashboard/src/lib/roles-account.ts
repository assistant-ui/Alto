// The person's OS roles in their appOS account (workers/cloud/roles.ts), for Settings' Roles section: which app holds
// each one, and developer mode. Only Settings changes them; no app can.
import { accountResource } from "./account-resource";
import type { RoleName, RolesState } from "./roles";

const roles = accountResource<RolesState>("roles");

export const loadRoles = roles.load;
export const onRolesChanged = roles.onChanged;

async function put(path: string, body: unknown): Promise<void> {
  const res = await roles.call(path, { method: "PUT", body: JSON.stringify(body) });
  if (!res.ok) {
    const b = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(b?.message ?? `The cloud answered ${res.status}.`);
  }
  await roles.load(true);
}

/** Gives `role` to the app `did`, or with null back to appOS's own. Throws the cloud's refusal. */
export const setRoleHolder = (role: RoleName, did: string | null) => put("", { role, app: did });

/** Developer mode: off, each role held by an app that needs it goes back to appOS's own. */
export const setRolesDevMode = (on: boolean) => put("/dev-mode", { on });
