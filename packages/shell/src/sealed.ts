// unstable_network: "none": the app runs on a sealed address (workers/sandbox/src/sealed.ts), where the browser lets it reach
// no server. What this page adds: the address, of which no other open copy may have the same one, the bundle and the
// publisher's document that the sandbox can't fetch there, and nothing of its own that would carry data out for the app.
import { sealedLabel } from "../../../workers/sandbox/src/config.ts";
import { browserDidFetch } from "../../app-bundle/src/swbn/did-fetch.ts";
import { checkIdentity, IdentityError, parseDid } from "../../app-bundle/src/swbn/identity.ts";
import { EmbedError, keepTrust, readTrust, type TrustStore } from "./copies.ts";

/** As many as one page of a site, and its other tabs, may have open of one app. */
const MOST = 10;
const lockName = (label: string, nth: number) => `alto:sealed:${label}:${nth}`;
/** A lock this page now holds, by what lets it go; undefined where somebody else has it. */
const take = (name: string, options: LockOptions) =>
  new Promise<(() => void) | undefined>((resolve) => {
    navigator.locks.request(name, options, (lock) => (lock ? new Promise<void>((done) => resolve(done)) : resolve(undefined))).catch(() => resolve(undefined));
  });

/**
 * Whether the locks below are shared with every other page of this site whose windows this one's frames could reach. The browser
 * keeps them by the top page's site: framed by another site, this page may be open a second time under a third, in a window either opened,
 * and both would get the same address.
 */
function sharesLocks(): boolean {
  if (window.top === window) return true;
  const above = (location as Location & { ancestorOrigins?: DOMStringList }).ancestorOrigins;
  return !!above?.length && [...above].every((origin) => origin === location.origin);
}

/** How long the first address is waited for while somebody has it: one an embed just left, in this page or the one before it, is free in a moment. */
const LEFT_MS = 200;

/**
 * The sealed label for one more open copy of the app whose label is `label`, and what frees it. Two open copies never share
 * one: frames of one origin can use each other's windows, and one of them could have left for a page the seal isn't on. A
 * Web Lock of this site's says who has which, across its tabs; the first is free again for the next, with what the app stored.
 */
export async function claimSealed(label: string): Promise<{ label: string; free: () => void }> {
  if (!navigator.locks) throw new EmbedError("network-not-limited", "This page can't keep two copies of an app apart (it has no Web Locks), so the app isn't opened.");
  if (!sharesLocks()) throw new EmbedError("framed", "This page is in a frame of another site, where unstable_network can't keep two copies of an app apart, so the app isn't opened. Open this page by itself.");
  for (let nth = 0; nth < MOST; nth++) {
    const name = lockName(label, nth);
    // The browser's own word first, with no clock on it. Even for an address nobody has, it can take a second right after the browser's start, and
    // a page loaded ahead (prerendered) gets it only once it is shown. At the next address the app would open as if all it stored was gone.
    let free = await take(name, { ifAvailable: true });
    if (!free && !nth) {
      // The wait ends with the answer to a question asked LEFT_MS from now: answers come in order, so a lock given by then is here first.
      const over = new AbortController();
      const stop = () => over.abort();
      setTimeout(() => void navigator.locks.query().then(stop, stop), LEFT_MS);
      free = await take(name, { signal: over.signal });
    }
    if (free) return { label: sealedLabel(label, nth), free };
  }
  throw new EmbedError("too-many", `This site has ${MOST} copies of this app open already, in all its tabs together, and unstable_network keeps each apart. One more opens once one of them is closed.`);
}

/**
 * Erases every sealed copy this site has of the app, not only the one asked: `erase(as)` erases the one `as` names. `own` is this embed's, whose
 * frame is blank already; `held`: its lock is still this embed's (destroyed, it may be another copy's by now). One that is open elsewhere on the site is left, and said once the others are gone.
 */
export async function eraseSealed(own: string, held: boolean, erase: (as: (label: string) => Promise<string>) => Promise<void>): Promise<void> {
  const label = own.slice(0, own.indexOf("-"));
  const left = await Promise.all(
    Array.from({ length: MOST }, async (_, nth) => {
      const copy = sealedLabel(label, nth);
      const free = held && copy === own ? () => {} : await take(lockName(label, nth), { ifAvailable: true });
      if (!free) return true;
      try {
        await erase(() => Promise.resolve(copy));
      } finally {
        free();
      }
      return false;
    }),
  );
  const open = left.filter(Boolean).length;
  if (open) throw new EmbedError("still-open", `${open === 1 ? "One more copy of this app is" : `${open} more copies of this app are`} open on this site and kept ${open === 1 ? "its" : "their"} data. The others are erased. Close ${open === 1 ? "it" : "them"} and erase again.`);
}

/** The app's DID document as this page reads it, for the sealed boot page to check the bundle's keys against. None for a did:key, which needs none. */
export async function publisherOf(id: string): Promise<{ url: string; status: number; body: string } | undefined> {
  const did = parseDid(id);
  if (!did || did.method === "key") return undefined;
  const url = `/__alto/did?id=${encodeURIComponent(did.id)}`;
  const res = await browserDidFetch(url);
  return { url, status: res.status, body: await res.text() };
}

/** Whether `document` (publisherOf) lists none of `signers`. One that couldn't be read says nothing. */
export const unlisted = (id: string, document: { status: number; body: string }) => (signers: string[]) =>
  checkIdentity(id, signers, { fetcher: () => Promise.resolve(new Response(document.body, { status: document.status })) }).then(
    () => false,
    (error) => error instanceof IdentityError,
  );

/**
 * A key its publisher withdrew counts at every sealed address of the app, not only where it was seen: the records this page keeps for
 * the others would still open a copy there while the publisher can't be reached. `own` is this embed's origin, `gone` says
 * whether a record's signers are withdrawn. Such a record is kept as expired, so the next open asks the publisher first.
 */
export async function expireWithdrawn(store: TrustStore, own: string, gone: (signers: string[]) => boolean | Promise<boolean>): Promise<void> {
  const [, before, label, after] = /^(https?:\/\/)([a-z2-7]+)-sealed[1-9]?(\..*)$/.exec(own) ?? [];
  if (!label) return;
  await Promise.all(
    Array.from({ length: MOST }, async (_, nth) => {
      const copy = `${before}${sealedLabel(label, nth)}${after}`;
      const trust = await readTrust(store, copy);
      if (!trust.identity?.verifiedAt || !(await gone(trust.identity.signers))) return;
      await keepTrust(store, copy, { ...trust, identity: { ...trust.identity, verifiedAt: 0 } });
    }),
  );
}
