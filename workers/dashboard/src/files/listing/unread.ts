import { CLOUD } from "../../lib/live-workers/model";
import { signedOutOf } from "../../runtime/live-workers/saved-hosts";
import { CloudError } from "../../platform/cloud/request";

/**
 * What to say when an answer needs what is on the hosts that didn't answer (`missing`, LiveWorkerList), or that refused this
 * shell's sign-in: it names them, for Alto's own pages only. An app gets other words (messages/sdk-handler.ts told).
 */
export const filesUnread = (missing: readonly string[] = [CLOUD]) => {
  const signedOut = missing.filter(signedOutOf);
  const off = missing.filter((h) => !signedOut.includes(h));
  const names = off.map((h) => (h === CLOUD ? "the Alto cloud" : h));
  const said = [
    signedOut.length && `You're signed out of ${new Intl.ListFormat("en").format(signedOut)}.`,
    off.length && `Alto can't reach ${names.join(" or ")} right now. Try again ${off.includes(CLOUD) ? "in a moment" : `when ${names.length > 1 ? "they're" : "it's"} on`}.`,
  ];
  return new CloudError("unreachable", said.filter(Boolean).join(" "));
};
