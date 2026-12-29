import type { CloudExports } from "./rpc";
import { fail } from "../answers";
import { BUILDS_FULL, YOURS_FULL } from "../files/storage/person-storage";
import { log } from "./log";
import { LIMITS } from "./config";

/** Inbox.spend for `user`; true when it can't be counted (an Inbox a deploy behind has no such method for some minutes). */
const spendToday = (exports: CloudExports, user: string, what: "newFilesPerDay" | "buildBytesPerDay", n: number): Promise<boolean> =>
  Promise.resolve(exports.Inbox.getByName(user).spend(what, n)).catch(() => true);

/** The refusal when `user` sent more bytes of builds today than LIMITS.buildBytesPerDay with these `bytes`; undefined when they fit, and then they are counted. */
export async function overBuilds(exports: CloudExports, user: string, bytes: number): Promise<Response | undefined> {
  const use = await exports.Workspace.getByName(user).storage(user, "builds").catch(() => undefined);
  if (use?.limit != null && use.used + bytes > use.limit) return fail("quota", BUILDS_FULL, 507);
  if (await spendToday(exports, user, "buildBytesPerDay", bytes)) return undefined;
  log("over-day-limit", { what: "buildBytesPerDay" });
  return fail("quota", `At most ${LIMITS.buildBytesPerDay / 1024 ** 3} GB of builds a day. Try again tomorrow.`, 507);
}

/**
 * The refusal when `user`'s storage is full, or they made LIMITS.newFilesPerDay files today; undefined while they may
 * make one more, and then it is counted.
 */
export async function overFiles(exports: CloudExports, user: string): Promise<Response | undefined> {
  const use = await exports.Workspace.getByName(user).storage(user, "files").catch(() => undefined);
  if (use?.limit != null && use.used >= use.limit) return fail("quota", YOURS_FULL, 507);
  if (await spendToday(exports, user, "newFilesPerDay", 1)) return undefined;
  log("over-day-limit", { what: "newFilesPerDay" });
  return fail("quota", `At most ${LIMITS.newFilesPerDay} new files a day. Try again tomorrow.`, 507);
}
