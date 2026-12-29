// --- Share links: /a/<app DID>/<LiveWorker id>?h=<bundle hash>#k=<invite key>

export function shareLink(did: string, liveWorker: string, hash: string | undefined, key: string): string {
  return `${liveWorkerLink(did, liveWorker, hash)}#k=${key}`;
}

/** A link that opens the app on a LiveWorker, for people who already hold a role in it: a share link without a key. */
export function liveWorkerLink(did: string, id: string, hash?: string): string {
  return `${location.origin}/a/${encodeURIComponent(did)}/${encodeURIComponent(id)}${hash ? `?h=${hash}` : ""}`;
}

/** The app path a share link lands on: the SDK reads it (alto.liveWorkers.launched()). */
export function liveWorkerStartPath(liveWorker: string, key: string): string {
  return `/#alto-actor=${encodeURIComponent(liveWorker)}&k=${key}`;
}
