import { SIGN_IN_ENDED } from "../../../../../packages/protocol/src/live-workers";
import { altoDesktop } from "../../platform/desktop/alto-desktop";
import { HostError, LiveWorkerHostClient, tokenHash, type HostKey } from "./host-client";
import type { SavedHost } from "./saved-hosts";

export { authorizeUrl, discoverHost, newAuthorization, newDpopKey, parseHostInput, redeemCode, revokeHostToken } from "./host-client";

/** What proves a request to a saved host: its key here, or Alto Desktop, asked for one proof at a time. */
export function keyOf({ url: host, key }: Pick<SavedHost, "url" | "key">): HostKey {
  if (key !== "app") return key;
  return {
    async prove(method, url, token) {
      const proof = await altoDesktop()?.hostProof?.({ host, method, url, ...(token && { tokenHash: await tokenHash(token) }) });
      // As the host itself refuses a sign-in it no longer takes: "signed-out" is the Alto cloud's word, with its own way back.
      if (!proof) throw new HostError(SIGN_IN_ENDED, `Alto on this computer has no key for ${new URL(host).host} any more. Sign in to it again.`, 401);
      return proof;
    },
  };
}
/** A saved host's client. */
export const clientFor = (h: SavedHost) => new LiveWorkerHostClient({ url: h.url, token: h.token, key: keyOf(h) });
