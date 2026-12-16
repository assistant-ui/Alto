// The webhook relay, a personal host's end (the cloud's end is relay.ts).
// Plain fetch, no runtime of its own: the host kit exports it for Node.
import { fromBase64 } from "../dashboard/src/lib/swbn/keys.ts";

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
  /** A relay nobody pulled for this long is gone: its URL answers 404. */
  idleMs: 30 * 86400_000,
  /** The relays one account has at once; past it POST /cli/relay answers 429. */
  perAccount: 100,
} as const;

/** The relay a pull went to expired (nobody pulled it for RELAY_LIMITS.idleMs): register a new one. */
export class RelayExpired extends Error {}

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
    if (res.status === 410) throw new RelayExpired("The relay expired: nobody pulled it for 30 days.");
    if (!res.ok) throw new Error(`The relay answered ${res.status}.`);
    const { deliveries } = (await res.json()) as { deliveries: { seq: number; at: number; headers: [string, string][]; body: string }[] };
    let handled = 0;
    let upTo: number | undefined;
    try {
      for (const d of deliveries) {
        await onDelivery({ seq: d.seq, at: d.at, headers: d.headers, body: fromBase64(d.body) });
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
  const register = async (): Promise<{ id: string; url: string; pull: string }> => {
    const res = await call(`${cloud}/api/cloud/cli/relay`, { method: "POST" });
    if (!res.ok) throw new Error(`The cloud refused a relay (${res.status}).`);
    return (await res.json()) as { id: string; url: string; pull: string };
  };
  const remove = async (relay: { id: string }): Promise<void> => {
    await call(`${cloud}/api/cloud/cli/relay/${relay.id}`, { method: "DELETE" });
  };
  return {
    /** A new relay. `url` is public; `pull` and `id` are the host's own. */
    register,
    /** One round: waits for deliveries, hands each over in order, acknowledges what was handled. Returns how many. */
    once,
    /**
     * Pulls until `signal` aborts (the pull in flight and a backoff end with it), backing off after an error. A relay
     * that expired (a host that was off for 30 days) is replaced: run registers a new one, hands it to `onReplaced` (keep
     * it, as register's answer: its `url` is the LiveWorker's webhookUrl now, which the app must give its senders again),
     * and pulls from it. Without `onReplaced`, run ends there, as nothing could reach the new URL.
     */
    async run(
      relay: { pull: string },
      onDelivery: (d: RelayDelivery) => Promise<unknown>,
      signal?: AbortSignal,
      onReplaced?: (relay: { id: string; url: string; pull: string }) => void | Promise<void>,
    ): Promise<void> {
      let wait = 1000;
      /** The relay made for an expired one, until onReplaced has kept it. */
      let replacing: { id: string; url: string; pull: string } | undefined;
      while (!signal?.aborted) {
        try {
          await once(relay, onDelivery, RELAY_LIMITS.waitS, signal);
          wait = 1000;
        } catch (e) {
          if (signal?.aborted) break;
          if (e instanceof RelayExpired) {
            if (!onReplaced) return;
            const made = (replacing ??= await register().catch(() => undefined));
            // Stopped meanwhile: the new relay is nobody's, so it goes (below).
            if (signal?.aborted) break;
            if (made) {
              // A save that fails (throwing or rejecting) keeps the new relay, backs off and hands it over again; the
              // old one stays expired.
              const saved = await Promise.resolve()
                .then(() => onReplaced(made))
                .then(() => true, () => false);
              if (saved) {
                replacing = undefined;
                relay = made;
                wait = 1000;
                continue;
              }
            }
          }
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
      // Stopped before onReplaced kept the new relay (in a pull, a backoff or a save): it goes.
      if (replacing) await remove(replacing).catch(() => {});
    },
    remove,
  };
}
