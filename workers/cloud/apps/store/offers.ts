// Who may start using an app that is offered to the team alone for now (workers/dashboard/team-apps.ts): the
// team, and whoever has a file of it already, in Trash too. Asked before a new file is made in the cloud (app-entry.ts)
// and before the shell adds the app by link (ShellEntry GET /offers).
import type { CloudExports } from "../../platform/rpc";
import { isTeamOnly } from "../../../dashboard/team-apps";
import { appStore, storageDid } from "../../identity/did/did-alias";

/** By the membership their latest sign-in named (handles.ts), without the extra members. Someone with none kept isn't of the team. */
export async function isOffered(exports: CloudExports, user: string, did: string): Promise<boolean> {
  if (!isTeamOnly(did)) return true;
  if ((await exports.Directory.getByName("all").memberNow(user, "")) === true) return true;
  const store = appStore(exports, await storageDid(exports, did));
  return store.ownsFile(user);
}

export const NOT_OFFERED = "This app isn't open to new people yet.";
