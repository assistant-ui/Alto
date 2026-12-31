import type { InstalledApp } from "../records/model";
import { bundleHash, bytesHash } from "../../../../../packages/app-bundle/src/swbn/verify";
import { isSigned, parseSignedBundle, verifySignatures } from "../../../../../packages/app-bundle/src/swbn/integrity";
import { BundleRangeError, HttpRangeSource } from "../../../../../packages/app-bundle/src/swbn/range";
import { limited } from "../../platform/cloud/answer-limit";
import { noAnswer } from "../../platform/cloud/refusal";
import { hostSilent } from "../../../../../packages/shell/src/read-hosted";

/** The hash of the app's bundle (bytesHash): what the cloud, hosts and share links call a build. */
export function appHash(app: Pick<InstalledApp, "bundleHash" | "bundle">): Promise<string> {
  return app.bundleHash ? Promise.resolve(app.bundleHash) : bundleHash(app.bundle);
}

/** True for an app its host serves: no bytes here, but a signed bundle at `bundleUrl`. */
export function isHosted(app: Pick<InstalledApp, "bundleUrl" | "bundle">): app is InstalledApp & { bundleUrl: string } {
  return !!app.bundleUrl && app.bundle.byteLength === 0;
}

const fetched = new Map<string, Promise<ArrayBuffer>>();

/**
 * The app's whole signed bundle: the stored one, or for an app its host serves, fetched once from its host for a host
 * that must be sent it (the cloud or a personal host running its LiveWorkers without this build), and checked: signed
 * as this app, and the build its record names.
 */
export function appBytes(app: Pick<InstalledApp, "bundleId" | "bundleUrl" | "bundleHash" | "bundle">): Promise<ArrayBuffer> {
  if (!app.bundleUrl || app.bundle.byteLength) return Promise.resolve(app.bundle);
  const key = `${app.bundleId} ${app.bundleHash ?? app.bundleUrl}`;
  let pending = fetched.get(key);
  if (!pending) {
    pending = (async () => {
      // Its words alone: an app that waits for this is told no code of a bundle's (told).
      const bytes = await fetchBundle(app.bundleUrl!, "omit").catch((e: Error) => {
        throw new Error(e.message, { cause: e });
      });
      const signed = isSigned(new Uint8Array(bytes)) ? parseSignedBundle(new Uint8Array(bytes)) : undefined;
      if (!signed || signed.did !== app.bundleId) throw new Error(`${app.bundleUrl} doesn't hold the expected app.`);
      await verifySignatures(signed);
      if (app.bundleHash && (await bytesHash(new Uint8Array(bytes))) !== app.bundleHash) throw new Error(`${app.bundleUrl} isn't the build this app runs.`);
      return bytes;
    })();
    pending.catch(() => {
      if (fetched.get(key) === pending) fetched.delete(key);
    });
    // A few at most: one per app whose backend needed it this session.
    if (fetched.size > 8) fetched.delete(fetched.keys().next().value!);
    fetched.set(key, pending);
  }
  return pending;
}

/** The whole bundle at `url`. `credentials`: a members-only folder needs the person's, which is the default. */
export async function fetchBundle(url: string, credentials?: RequestCredentials): Promise<ArrayBuffer> {
  const res = await askHost(url, { credentials });
  if (!res.ok) throw new Error(`Couldn't get the app from ${new URL(url, location.href).host} (${res.status}).`);
  return res.arrayBuffer();
}

/** Out of reach is an outage too, as hostSilent is; fetch's own words differ by browser. */
const lost = (url: string) => (e: unknown): never => {
  throw e instanceof TypeError ? new BundleRangeError(noAnswer("repeatable", new URL(url, location.href).host), "fetch", { cause: e }) : e;
};

/**
 * What an app's host answers, as it comes: a large one takes its time on a slow line, a host that says nothing for as long
 * as `limited` gives it doesn't get it. A `signal` is the caller's own limit, in place of that one: an app's first opening
 * waits longer. Whoever needs no more of it cancels the body.
 */
export async function askHost(url: string, init?: RequestInit): Promise<Response> {
  const own = init?.signal;
  const within = <T,>(ask: (signal: AbortSignal) => Promise<T>) => (own ? ask(own) : limited("log", hostSilent, ask));
  const res = await within((signal) => fetch(url, { ...init, signal }).catch(lost(url)));
  const from = res.body?.getReader();
  let ended: unknown;
  const body = from && new ReadableStream<Uint8Array>({
    async pull(to) {
      const { done, value } = await within(() => from.read().catch(lost(url))).catch((e: unknown) => {
        void from.cancel().catch(() => {});
        throw (ended = e);
      });
      if (done) to.close();
      else to.enqueue(value);
    },
    cancel: (why) => from.cancel(why),
  });
  const answer = Object.defineProperty(new Response(body, res), "url", { value: res.url });
  // Chrome's says "Failed to fetch" whatever ended the body.
  const whole = answer.arrayBuffer.bind(answer);
  answer.arrayBuffer = () => whole().catch((e: unknown) => Promise.reject(ended ?? e));
  return answer;
}

/** The app's bundle at `url` by range (askHost). */
export const hostSource = (url: string): HttpRangeSource => new HttpRangeSource(url, (_, init) => askHost(url, init));
