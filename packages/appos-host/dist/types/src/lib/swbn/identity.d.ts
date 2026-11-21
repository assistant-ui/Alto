import { type PublicKey } from "./keys";
export type DidMethod = "key" | "web" | "plc";
export type AppIdentity = {
    method: "key";
    id: string;
    key: PublicKey;
} | {
    method: "web";
    id: string;
    host: string;
    path: string[];
    url: string;
} | {
    method: "plc";
    id: string;
    url: string;
};
/** True for a public hostname: 2+ lowercase DNS labels, not an IP. */
export declare function isPublicHostname(host: string): boolean;
/** True for a public hostname that names no private or special-use network. */
export declare function isPublicHost(host: string): boolean;
/** The did:key for an Ed25519 public key. */
export declare function didKeyFor(raw: Uint8Array): string;
/** Parses a DID this sandbox can run, or returns undefined. */
export declare function parseDid(id: unknown): AppIdentity | undefined;
/** Characters of base32 in a label: all 256 bits of SHA-256. */
export declare const LABEL_CHARS = 52;
/** The origin label a DID runs on. */
export declare function labelForId(id: string): Promise<string>;
/**
 * The origin label of an app served from a URL (decision 17): the same
 * hash as a DID's, of its normalized URL (src/lib/remote.ts). A URL starts
 * with "https:" or "http:", a DID with "did:", so the two never collide.
 */
export declare function labelForUrl(base: string): Promise<string>;
/**
 * The identity of an unsigned .wbn served at `raw` (appos-host embeds): its
 * URL without query or fragment. Only https, or http on localhost for dev;
 * its origin label is labelForUrl of it. Undefined if not allowed.
 */
export declare function bundleUrlId(raw: unknown): string | undefined;
/**
 * appOS's own hosts: app origins, the dashboard and its account's
 * workers.dev names. Nothing fetches these on an app's behalf.
 */
export declare function isPlatformHost(host: string): boolean;
/** True if a label can belong to an app identity (no hyphen, 52 base32). */
export declare function isAppLabel(label: string): boolean;
/**
 * The keys a DID document lets sign bundles: Ed25519 and P-256 keys in
 * assertionMethod, each embedded or a "<did>#fragment" reference into this
 * document's verificationMethod, with controller === the DID. Keys
 * elsewhere (authentication, other documents) don't count. Other key types,
 * such as the secp256k1 atproto key of most did:plc accounts, are skipped.
 */
export declare function keysFromDidDocument(doc: unknown, did: string): string[];
/**
 * The update feeds (updates.json URLs) a DID document names in a service
 * entry `{ "type": "AppOSUpdates", "serviceEndpoint": "https://…" }`. Only
 * string https endpoints count; at most four.
 */
export declare function updateFeedsFromDidDocument(doc: unknown, did: string): string[];
/** The atproto handle a did:plc document claims (not verified). */
export declare function claimedHandle(doc: unknown): string | undefined;
export interface PublisherKeys {
    keys: string[];
    /** Where the keys came from, e.g. the did.json URL. */
    sources: string[];
    /** False when the publisher could not be asked (offline, down). */
    reached: boolean;
}
/** Answers "which keys may sign for this DID right now?" for one method. */
export interface KeyResolver {
    resolveAllowedKeys(identity: AppIdentity, fetcher?: (url: string) => Promise<Response>): Promise<PublisherKeys>;
}
/**
 * Resolves did:web and did:plc documents through the sandbox's same-origin
 * proxy, GET /__appos/did?id=<did> (see sandbox/api.ts).
 */
export declare const didDocumentResolver: KeyResolver;
/** did:key needs no network: the DID is the key. */
export declare const didKeyResolver: KeyResolver;
export declare const RESOLVERS: Record<DidMethod, KeyResolver>;
/** What an origin remembers about the app it holds. */
export interface VerifiedIdentity {
    id: string;
    method: DidMethod;
    /** Keys that signed the stored bundle. */
    signers: string[];
    /** Keys the DID allows now. */
    keys: string[];
    /** The key list seen at first install. */
    pinnedKeys: string[];
    /** The current key list differs from the pinned one. */
    keysChanged: boolean;
    sources: string[];
    verifiedAt: number;
    /** Verified from the cached key list because the publisher was unreachable. */
    offline?: boolean;
    /** did:plc: the handle the document claims, unverified. */
    handle?: string;
}
export declare class IdentityError extends Error {
    code: string;
}
/** The signer is listed by the DID but not trusted from before: needs a takeover. */
export declare class KeysChangedError extends IdentityError {
    code: string;
}
/**
 * Decides whether `signers` may run as the DID `id` on the origin `label`.
 * `previous` is what the origin stored last time, for pinning and offline use.
 */
export declare function checkIdentity(id: string, signers: string[], label: string | undefined, { previous, fetcher, resolvers, takeover, now, }?: {
    previous?: VerifiedIdentity;
    /** The user chose to replace the app (its data is erased): accept new keys. */
    takeover?: boolean;
    fetcher?: (url: string) => Promise<Response>;
    resolvers?: Partial<Record<DidMethod, KeyResolver>>;
    now?: number;
}): Promise<VerifiedIdentity>;
