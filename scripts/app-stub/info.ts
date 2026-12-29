// What worker.info() answers under pnpm app:stub (scripts/app-stub.mjs), as an app's page gets it from the cloud's runner
// (workers/cloud/runtime/runner/app-runner.ts, "_info").
import type { LiveWorkerInfo } from "../../packages/sdk/src/index.ts";
import { grantsFrom, isGrantRole, isRole, type GrantRole } from "../../workers/dashboard/src/lib/live-workers/model.ts";

/** Every field of LiveWorkerInfo, one the stub has nothing for as undefined: a new field is a type error here until the stub answers it. */
type Info = { [K in keyof Required<LiveWorkerInfo>]: LiveWorkerInfo[K] } & {
  /** Who is asking, which the cloud answers too. */
  me: string;
};

export function stubInfo(
  file: Pick<Info, "id" | "className" | "owner" | "storage">,
  /** Who asks, as the request's x-alto-user and x-alto-roles say. */
  caller: { user: string; roles: string[] },
  /** Who is on the file: what the platform's profiles() and members() answer the backend, so all three say the same. */
  profiles: { id: string; role: string }[],
  members: { roles: Record<string, GrantRole> },
): Info {
  const roles = caller.roles.filter(isRole);
  // The owner shown a smaller role (?role=viewer&user=simon) is no owner here, as one the shell caps.
  const isOwner = caller.user === file.owner && roles[0] === "owner";
  const people = Object.fromEntries(profiles.flatMap(({ id, role }) => (isGrantRole(role) ? [[id, role]] : [])));
  return {
    ...file,
    isOwner,
    me: caller.user,
    roles,
    grants: isOwner ? grantsFrom(file.owner, { ...people, ...members.roles }).grants : undefined,
    openWeb: null,
    address: undefined,
    running: { version: "0", hash: "stub" },
    pending: undefined,
    features: undefined,
  };
}
