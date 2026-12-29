/**
 * The one path the shell frames another host's DBAT broker at: the shell's CSP allows it, and only it, on any https
 * host (workers/dashboard/csp.ts), and src/runtime/dbat/remote.ts frames no broker a host's metadata puts elsewhere.
 */
export const REMOTE_BROKER_PATH = "/dbat/frame";
