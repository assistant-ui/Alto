// A LiveWorker method call sent straight from the app's origin to its host, with the app's own token, so the shell
// relays none of what it carries (a sign-in's code, a client secret, mail or events): Mail's and Calendar's every call
// to their file, through backend.fetch, which sends the app's data straight to the file's host.
//
// No fallback to the shell's port: where the shell names no broker for the file's host (a file on another host, appOS
// signed out), the call fails with words that say so.
import { backend, CloudError, type LiveWorker } from "@assistant-ui/appos";

const UNREACHABLE: Record<string, string> = {
  "no-broker": "This appOS can't hand the app a token of its own for this file's host (signed out, or a host without direct calls), and the app doesn't send your data through appOS.",
  "wrong-host": "This file's host doesn't take the app's calls directly here, and the app doesn't send your data through appOS.",
};

/** `worker`'s method `method` with `args`, as `worker.call` does, but straight to the host. Throws a CloudError. */
export async function callDirect<T = unknown>(worker: LiveWorker, method: string, ...args: unknown[]): Promise<T> {
  let res: Response;
  try {
    res = await backend.fetch(`${worker.path}/_rpc`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ method, args }),
    });
  } catch (e) {
    if (e instanceof CloudError && UNREACHABLE[e.code]) throw new CloudError(e.code, UNREACHABLE[e.code]!, e.status, e.details);
    throw e;
  }
  const body = (await res.json().catch(() => null)) as ({ result?: T; error?: unknown; message?: unknown } & Record<string, unknown>) | null;
  if (!res.ok || !body) {
    const code = typeof body?.error === "string" ? body.error : "error";
    throw new CloudError(code, typeof body?.message === "string" ? body.message : `${method} failed (${res.status})`, res.status, body ?? {});
  }
  return body.result as T;
}

/**
 * What a failed call shows, and its way on: Sign in when the file's host wants the person first (signed out there, or
 * this appOS not let in yet). Asking again then brings up appOS's "Connect <host>", whose Continue goes to that host's
 * sign-in; anything else, Try again. A problem is never shown without one.
 */
export type Problem = { text: string; signIn: boolean };
export const problemOf = (e: unknown): Problem => ({
  text: e instanceof Error ? e.message : String(e),
  signIn: e instanceof CloudError && (e.code === "login_required" || e.code === "consent_required"),
});
