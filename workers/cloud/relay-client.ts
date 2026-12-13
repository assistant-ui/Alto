// The webhook relay, a personal host's end (the cloud's end is relay.ts).
// Plain fetch, no runtime of its own: the host kit exports it for Node.

export const RELAY_LIMITS = {
  /** A delivery's body. */
  bodyBytes: 1024 * 1024,
  /** Deliveries waiting for the host; past it a sender gets 429. */
  waiting: 100,
  /** A delivery nobody pulled is dropped after this long. */
  keepMs: 3 * 86400_000,
  /** Deliveries per minute per relay. */
  perMinute: 120,
  /** The longest a pull waits for a delivery. */
  waitS: 25,
} as const;

export interface RelayDelivery {
  seq: number;
  at: number;
  /** The sender's headers (its signature among them); no credentials, nothing the platform sets. */
  headers: [string, string][];
  /** The body's bytes. */
  body: Uint8Array;
}

/**
 * `register()` once per LiveWorker (keep what it answers: `url` is what env.appos.webhookUrl() gives the app), then
 * `run()` for as long as the host is up. `onDelivery` hands the request to the LiveWorker's onWebhook; when it resolves
 * the delivery is acknowledged, when it throws it comes again (at least once).
 */
export function relayClient(options: { cloud: string; token: () => Promise<string | null>; fetch?: typeof fetch }) {
  const doFetch = options.fetch ?? fetch;
  const cloud = options.cloud.replace(/\/$/, "");
  const call = async (url: string, init: RequestInit = {}) => {
    const token = await options.token();
    if (!token) throw new Error("The host isn't signed in to the cloud.");
    return doFetch(url, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), authorization: `Bearer ${token}` } });
  };
  const once = async (relay: { pull: string }, onDelivery: (d: RelayDelivery) => Promise<unknown>, waitS: number = RELAY_LIMITS.waitS, signal?: AbortSignal): Promise<number> => {
    const res = await call(`${relay.pull}?wait=${waitS}`, { signal });
    if (!res.ok) throw new Error(`The relay answered ${res.status}.`);
    const { deliveries } = (await res.json()) as { deliveries: { seq: number; at: number; headers: [string, string][]; body: string }[] };
    let handled = 0;
    let upTo: number | undefined;
    try {
      for (const d of deliveries) {
        await onDelivery({ seq: d.seq, at: d.at, headers: d.headers, body: Uint8Array.from(atob(d.body), (c) => c.charCodeAt(0)) });
        upTo = d.seq;
        handled++;
      }
    } finally {
      if (upTo !== undefined) {
        const ack = await call(relay.pull.replace(/\/pull$/, "/ack"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ upTo }) });
        // Not acknowledged: they come again (at least once), and the next round backs off.
        if (!ack.ok) throw new Error(`The relay refused the acknowledgement (${ack.status}).`);
      }
    }
    return handled;
  };
  return {
    /** A new relay. `url` is public; `pull` and `id` are the host's own. */
    async register(): Promise<{ id: string; url: string; pull: string }> {
      const res = await call(`${cloud}/api/cloud/cli/relay`, { method: "POST" });
      if (!res.ok) throw new Error(`The cloud refused a relay (${res.status}).`);
      return (await res.json()) as { id: string; url: string; pull: string };
    },
    /** One round: waits for deliveries, hands each over in order, acknowledges what was handled. Returns how many. */
    once,
    /** Pulls until `signal` aborts (the pull in flight and a backoff end with it), backing off after an error. */
    async run(relay: { pull: string }, onDelivery: (d: RelayDelivery) => Promise<unknown>, signal?: AbortSignal): Promise<void> {
      let wait = 1000;
      while (!signal?.aborted) {
        try {
          await once(relay, onDelivery, RELAY_LIMITS.waitS, signal);
          wait = 1000;
        } catch {
          if (signal?.aborted) return;
          await new Promise<void>((r) => {
            const done = () => {
              clearTimeout(timer);
              signal?.removeEventListener("abort", done);
              r();
            };
            const timer = setTimeout(done, wait);
            signal?.addEventListener("abort", done);
          });
          wait = Math.min(wait * 2, 60_000);
        }
      }
    },
    async remove(relay: { id: string }): Promise<void> {
      await call(`${cloud}/api/cloud/cli/relay/${relay.id}`, { method: "DELETE" });
    },
  };
}
