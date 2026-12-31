// The webhook relay, a personal host's end (the cloud's end is relay.ts).
// Plain fetch, no runtime of its own: the host kit exports it for Node.
import { fromBase64 } from "../../../../packages/app-bundle/src/swbn/keys.ts";

export const RELAY_LIMITS = {
  /** A delivery's body. */
  bodyBytes: 1024 * 1024,
  /** Deliveries waiting for the host; past it a sender gets 429. */
  waiting: 100,
  /** A delivery nobody pulled is dropped after this long. */
  keepMs: 3 * 86400_000,
  /** The longest a delivery the LiveWorker threw on waits before it is given again. */
  retryMaxMs: 3600_000,
  /** Deliveries put aside at once (they don't count toward `waiting`); past it the oldest is dropped. */
  aside: 20,
  /** Deliveries per minute per relay. */
  perMinute: 120,
  /** The longest a pull waits for a delivery. */
  waitS: 25,
  /** A relay nobody pulled for this long is gone: its URL answers 404. */
  idleMs: 30 * 86400_000,
  /** The relays one account has at once; past it POST /cli/relay answers 507. */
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
  /** The query the sender used ('' or '?…'), to put on the URL of the request handed to onWebhook. */
  search?: string;
  /** Its last try: keepMs runs out before another. A throw now drops it. */
  last?: boolean;
}

/**
 * `register()` once per LiveWorker (keep what it answers: `url` is what env.alto.webhookUrl() gives the app), then
 * `run()` for as long as the host is up. `onDelivery` hands the request to the LiveWorker's onWebhook; when it resolves
 * the delivery is acknowledged. When it throws, the cloud keeps the delivery aside and gives it again later, waiting
 * as long as it has waited so far (1 s, 2 s, 4 s, … up to RELAY_LIMITS.retryMaxMs), while the ones behind it come. A
 * throw on its last try (`last`, before RELAY_LIMITS.keepMs, 3 days, runs out) drops it: logged, and `onDropped` hears
 * of it (a throw there is run's error like any other; the delivery stays dropped). The cloud keeps the schedule, on its
 * own clock, so a restart keeps it. Past RELAY_LIMITS.aside put aside at once, the cloud drops the oldest (logged there).
 */
export function relayClient(options: {
  cloud: string;
  token: () => Promise<string | null>;
  fetch?: typeof fetch;
  onDropped?: (delivery: RelayDelivery, error: unknown) => void | Promise<void>;
}) {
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
    const { deliveries } = (await res.json()) as { deliveries: { seq: number; at: number; headers: [string, string][]; body: string; search?: string; last?: boolean }[] };
    let handled = 0;
    /** Handled or dropped: acknowledged by seq, never by a range, which would take the ones put aside too. */
    const seqs: number[] = [];
    const aside: number[] = [];
    const post = async (route: string, body: unknown) => {
      const res = await call(relay.pull.replace(/\/pull$/, `/${route}`), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      // Not taken: the deliveries come again (at least once), and the next round backs off.
      if (!res.ok) throw new Error(`The relay refused ${route} (${res.status}).`);
    };
    try {
      for (const d of deliveries) {
        const delivery: RelayDelivery = { seq: d.seq, at: d.at, headers: d.headers, body: fromBase64(d.body), search: d.search ?? "", ...(d.last && { last: true }) };
        try {
          await onDelivery(delivery);
          handled++;
          seqs.push(d.seq);
        } catch (error) {
          // The cloud says when it comes again, and which try is the last.
          if (!d.last) {
            aside.push(d.seq);
            continue;
          }
          seqs.push(d.seq);
          console.warn(`relay: dropped delivery ${d.seq}, still failing after ${Math.round(RELAY_LIMITS.keepMs / 3600_000)} h`);
          await options.onDropped?.(delivery, error);
        }
      }
    } finally {
      if (seqs.length) await post("ack", { seqs });
      for (const seq of aside) await post("later", { seq });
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
    /** One round: waits for deliveries, hands each over in order, acknowledges what was handled or dropped and puts aside what threw. Returns how many were handled. */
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
