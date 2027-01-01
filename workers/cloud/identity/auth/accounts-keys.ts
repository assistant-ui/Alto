// The public keys accounts signs access tokens with, kept near every Worker instance (the KV namespace ACCOUNTS_KEYS),
// so a sign-in is checked without asking accounts first. The cloud alone writes them, every three minutes (worker.ts
// scheduled); the cloud and the dashboard Worker read them, each through its verifier's fetch.
//
// A copy says when accounts gave it, and the verifier (authical) counts a key's ten minutes from then: a withdrawn key
// is good no longer than it would be without the copy. A copy that is missing, late or too old, and a key id it doesn't
// hold, go to accounts itself, as does everything while nothing is kept.

/** The namespace, as both Workers use it: a copy under the address it came from. */
export interface AccountsKeys {
  get(key: string, type: "json"): Promise<unknown>;
  put(key: string, value: string): Promise<void>;
}
type Copy = { at: number; keys: unknown[] };

const PATH = "/api/auth/jwks";
/** A copy that takes longer than this is no help: accounts is asked. */
const WAIT_MS = 300;

/** Asks accounts for its keys and keeps the answer. Throws when there is none: the copy before it stands until it is too old. */
export async function keepAccountsKeys(kept: AccountsKeys, issuer: string): Promise<void> {
  const url = new URL(PATH, issuer).href;
  const asked = Date.now();
  const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`accounts' keys: ${response.status}`);
  const { keys } = (await response.json()) as { keys?: unknown };
  if (!Array.isArray(keys)) throw new Error("accounts' keys: no keys");
  // A cache in front of accounts says how old its answer is.
  const at = asked - Math.max(0, Number(response.headers.get("age")) || 0) * 1000;
  await kept.put(url, JSON.stringify({ at, keys } satisfies Copy));
}

/** `ask`, except that accounts' keys come from the kept copy, with its age; `no-cache` (the verifier looks for a key it doesn't know) asks accounts. */
export function withKeptKeys(kept: AccountsKeys | undefined, issuer: string, ask: typeof fetch): typeof fetch {
  const url = new URL(PATH, issuer).href;
  return async (input, init) => {
    if (kept && input === url && !new Headers(init?.headers).has("cache-control")) {
      const copy = (await Promise.race([kept.get(url, "json"), new Promise((late) => setTimeout(late, WAIT_MS))]).catch(() => null)) as Partial<Copy> | null | undefined;
      if (typeof copy?.at === "number" && Array.isArray(copy.keys)) return Response.json({ keys: copy.keys }, { headers: { age: String(Math.ceil((Date.now() - copy.at) / 1000)) } });
    }
    return ask(input, init);
  };
}
