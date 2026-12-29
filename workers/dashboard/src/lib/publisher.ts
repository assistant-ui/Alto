// Who an app is by, as Alto checked it: never a name the app gives itself. App info, Home and the tab say it; so do
// Alto's dialogs that ask the person something for an app (PermissionPrompts), under the app's name.

import type { AppSummary, InstalledApp } from "../apps/records/model";
import { canOpenCached, isPlatformHost, parseDid } from "../../../../packages/app-bundle/src/swbn/identity.ts";
import { hostedBy } from "./remote.ts";
import { readMintDid } from "../../../cloud/apps/publishing/mint-did.ts";
import { readTownDid, TOWN } from "../../../cloud/town-did.ts";

/** What publisherLabel reads: the app's record, as installed (InstalledApp has every field). */
export type PublisherOf = Pick<AppSummary, "bundleId" | "signedHere" | "source" | "sandbox" | "provenance" | "trust"> & Pick<InstalledApp, "changedBy"> & { verifiedId?: string; remote?: unknown };

interface PublisherInfo {
  text: string;
  /** The keys that signed the app are its DID's, as Alto checked. */
  verified: boolean;
  /** Imported unsigned: signed on this device only so it can run. */
  unsigned?: boolean;
  /** A did:web or did:plc app's publisher, as text (publisherOf). */
  who?: string;
  /** The ✓: `verified`, and `who` is itself proven, a domain that is the publisher's or Alto. */
  check?: boolean;
  /** Alto found the publisher's keys revoked or changed since: never a ✓ then. */
  keysChanged?: boolean;
}

/** Mint stores that are Alto's own: their names are kept from everyone else (workers/cloud/apps/publishing/mint-core.ts). */
const ALTO_STORES = new Set(["assistant-ui"]);

/**
 * Who a did:web or did:plc is, in words that say no more than the DID proves, and whether the name itself is proven
 * once its keys are checked, so it may have the ✓: a domain, when the whole domain is the publisher's to answer for
 * (no path), or Alto, for its own apps. A path is one of many a host may give out (a code host's, a site builder's), so
 * it shows whole and has none. Nor has a name somebody picked on an Alto host, a Mint store's: nobody checked it's theirs.
 */
function publisherOf(did: NonNullable<ReturnType<typeof parseDid>>, mintHost: string): { who: string; proven: boolean } {
  if (did.method !== "web") return { who: did.id, proven: false };
  const mint = readMintDid(did.id, isPlatformHost(did.host!) ? did.host! : mintHost);
  if (mint) return ALTO_STORES.has(mint.store) && isPlatformHost(did.host!) ? { who: mint.store, proven: true } : { who: `${mint.store} on Mint, not reviewed by Alto`, proven: false };
  // Its person's public name, which they picked: nobody checked who they are.
  const town = readTownDid(did.id);
  if (town) return { who: `${town.name}.${TOWN}, not reviewed by Alto`, proven: false };
  const path = did.path ?? [];
  if (isPlatformHost(did.host!)) {
    const own = path.length === 2 && (path[0] === "apps" || path[0] === "shell") && !did.host!.endsWith(".alto.town");
    return own ? { who: did.host!, proven: true } : { who: `${[did.host, ...path].join("/")}, not reviewed by Alto`, proven: false };
  }
  // Alto's maker, whose domain gives no paths to anyone else: the Board is there.
  if (did.host === "assistant-ui.com") return { who: did.host, proven: true };
  return { who: [did.host, ...path].join("/"), proven: path.length === 0 };
}

const provenanceOf = (app: PublisherOf) =>
  app.provenance ??
  // Older installs: a local key on a file or URL means it came in unsigned.
  (app.source?.kind === "push" || app.source?.kind === "dev" ? "created" : app.signedHere ? "imported" : undefined);

/** Whether the person can publish the app (developer/publish-dialog.tsx): one made or forked on this device. For each kind it allows, what it is published as (publishedAs) must outlive its removal (apps/records/remove.ts removeApp). */
export const canPublish = (app: PublisherOf): boolean => !app.remote && parseDid(app.bundleId)?.method === "key" && provenanceOf(app) === "created";

/**
 * Who an app is by: "by simonfarshid.com ✓" (did:web), "by example.com/apps/riff" or "by did:plc:…"
 * once its sandbox verified the DID, "Made on this device" for did:key apps
 * whose key is here (or came from `alto push` here), else "Unverified
 * publisher".
 */
export function publisherLabel(app: PublisherOf, mintHost: string = globalThis.location?.host ?? ""): PublisherInfo {
  if (app.remote) return { text: hostedBy(app.bundleId), verified: false };
  const did = parseDid(app.bundleId);
  if (did && did.method !== "key") {
    // A check that found the signer no longer listed keeps the identity with verifiedAt 0 (sandbox-frame.ts watchKeys):
    // the keys changed, so no ✓, whatever an earlier report said. Else this boot's check of the DID (verifiedId), or a
    // kept report or read of it that still holds (canOpenCached: a real check, not yet too old). A kept one that is too
    // old proves nothing now: "not verified" until the app's next open checks again.
    const trusted = app.trust?.identity;
    const keysChanged = trusted?.id === app.bundleId && trusted.verifiedAt === 0;
    const verified =
      !keysChanged && (app.verifiedId === app.bundleId || canOpenCached(app.bundleId, app.sandbox?.identity) || canOpenCached(app.bundleId, trusted));
    const { who, proven } = publisherOf(did, mintHost);
    if (keysChanged) return { text: `by ${who}: its keys changed, not verified`, verified: false, who, keysChanged };
    const check = verified && proven;
    return { text: `by ${who}${check ? " ✓" : ""}`, verified, who, check };
  }
  const provenance = provenanceOf(app);
  if (provenance === "created") return { text: "Made on this device", verified: false };
  if (provenance === "imported") return { text: "Unsigned", verified: false, unsigned: true };
  return { text: "Unverified publisher", verified: false };
}

/**
 * The line under an app's name in Alto's dialogs: "By simonfarshid.com ✓" once Alto checked the publisher's DID,
 * "By stripe on Mint, not reviewed by Alto" for a name nobody checked, "By simonfarshid.com, not verified" before, "By simonfarshid.com: its keys changed, not verified" once Alto found
 * them revoked or changed, "Made on this device", "Unsigned, by an unknown publisher", or "By an
 * unverified publisher"; for a draft, the apps that may change it.
 */
export function authorLine(app: PublisherOf): string {
  if (app.changedBy) return `A draft that ${app.changedBy} can change at any time`;
  const p = publisherLabel(app);
  if (p.keysChanged) return `By ${p.who}: its keys changed, not verified`;
  if (p.who) return p.verified ? `By ${p.who}${p.check ? " ✓" : ""}` : `By ${p.who}, not verified`;
  if (p.unsigned) return "Unsigned, by an unknown publisher";
  if (p.text === "Unverified publisher") return "By an unverified publisher";
  return p.text;
}
