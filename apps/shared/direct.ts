// A LiveWorker method call sent straight from the app's origin to its host, with the app's own token, so the shell
// relays none of what it carries (a sign-in's code, a client secret, mail or events): Mail's and Calendar's every call
// to their file. The one place that names the SDK's direct path, so its public name can change here alone.
//
// No fallback to the shell's port: where the shell names no broker for the file's host (a file on another host, appOS
// signed out), the call fails with words that say so.
import { appos, CloudError, type LiveWorker } from "@assistant-ui/appos";

const UNREACHABLE: Record<string, string> = {
  "no-broker": "This appOS can't hand the app a token of its own for this file's host (signed out, or a host without direct calls), and the app doesn't send your data through appOS.",
  "wrong-host": "This file's host doesn't take the app's calls directly here, and the app doesn't send your data through appOS.",
};

/** `worker`'s method `method` with `args`, as `worker.call` does, but straight to the host. Throws a CloudError. */
export async function callDirect<T = unknown>(worker: LiveWorker, method: string, ...args: unknown[]): Promise<T> {
  let res: Response;
  try {
    res = await appos.dbat.fetch(`${worker.path}/_rpc`, {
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
