// What a host says the file with a LiveWorker id is: whose app it is of, and its title. The one way from an id in an
// address to a file here, for Alto's window and an app by itself: an id alone
// says nothing of the file, so no record of it is made on this device before its host has answered for it.
import { PartError } from "../../platform/browser/stale-chunks";
import { saidNo } from "../../platform/cloud/refusal";
import { CloudError } from "../../platform/cloud/request";
import { cloudFile } from "../listing/cloud-tree";
import { loadAccount } from "../../account/session";
import type { HostFile } from "../../runtime/live-workers/hosts";
import { CLOUD, parseLiveWorkerId } from "../../../../../packages/protocol/src/live-workers";
import { hostClient, loadHosts } from "../../runtime/live-workers/saved-hosts";

/**
 * The file, or why there is none to open. Only the host's answer says a file isn't there ("missing": nothing at the id,
 * or it isn't the person's); a lookup that failed (a network error, an outage) is "unreachable", to try again.
 * "add-host": this device isn't signed in to the host. "refused": the host no longer takes this device's sign-in.
 * "unavailable": no cloud here.
 */
export type AtHost = { file: HostFile; host: string } | { no: "sign-in" | "add-host" | "unreachable" | "refused" | "missing" | "unavailable"; host: string };

/** `again`: after a try that failed, so who is signed in is read anew. */
export async function fileAtHost(id: string, again = false): Promise<AtHost> {
  const host = parseLiveWorkerId(id)!.host;
  let file: HostFile | undefined;
  if (host === CLOUD) {
    const account = await loadAccount(again);
    if (account.status === "unavailable") return { no: account.unreachable ? "unreachable" : "unavailable", host };
    if (account.status !== "signed-in") return { no: "sign-in", host };
    try {
      file = await cloudFile(account.user.id, id);
    } catch (e) {
      if (e instanceof CloudError && e.answered) {
        if (e.code === "signed-out") return { no: "sign-in", host };
        if (e.code === "no-cloud") return { no: "unavailable", host };
        if (e.code === "not-found" || e.code === "not-member" || e.code === "no-actor") return { no: "missing", host };
        throw e;
      }
      return { no: "unreachable", host };
    }
  } else {
    const saved = (await loadHosts()).hosts.find((h) => h.id === host);
    if (!saved) return { no: "add-host", host };
    try {
      file = (await hostClient(saved).files()).find((f) => f.id === id);
    } catch (e) {
      if (e instanceof PartError) throw e;
      const status = (e as { status?: number }).status;
      if (status === 404) return { no: "missing", host };
      if (status === 401 || status === 403) return { no: "refused", host };
      if (status && saidNo(status)) throw e;
      return { no: "unreachable", host };
    }
  }
  return file ? { file, host } : { no: "missing", host };
}
