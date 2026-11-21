export type KeyType = "ed25519" | "ecdsa-p256";
export interface PublicKey {
    type: KeyType;
    raw: Uint8Array;
}
/** RFC 4648 base32, lowercase, no padding. */
export declare function base32(bytes: Uint8Array): string;
export declare function toBase64Url(bytes: Uint8Array): string;
/** Decodes base64 or base64url, padded or not. Throws on anything else. */
export declare function fromBase64(text: string): Uint8Array;
export declare function formatKey(key: PublicKey): string;
/** Parses "ed25519:<base64>" (or "ecdsa-p256:…"). Returns undefined if invalid. */
export declare function parseKey(text: unknown): PublicKey | undefined;
/** The canonical text form of a key string, or undefined if invalid. */
export declare function normalizeKey(text: unknown): string | undefined;
export declare function sha256(bytes: Uint8Array): Promise<Uint8Array>;
/** Decodes lowercase unpadded base32. Undefined unless it round-trips. */
export declare function fromBase32(text: string): Uint8Array | undefined;
export declare function base58btc(bytes: Uint8Array): string;
export declare function fromBase58btc(text: string): Uint8Array | undefined;
/** "z6Mk…" (Ed25519) or "zDn…" (P-256, compressed) multibase to a key. */
export declare function parseMultikey(text: unknown): PublicKey | undefined;
export declare function toMultikey(key: PublicKey): string;
/** A JWK (OKP/Ed25519 or EC/P-256) to a key. */
export declare function parseJwk(jwk: unknown): PublicKey | undefined;
