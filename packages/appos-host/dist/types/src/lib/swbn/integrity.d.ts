import { type PublicKey } from "./keys";
export declare const MAGIC: Uint8Array<ArrayBuffer>;
/**
 * "2b\0\0", what Chrome and wbn-sign 0.3.x write and read. (The explainer's
 * text says "2\0\0\0"; implementations use 2b.) The only version accepted.
 */
export declare const VERSION: Uint8Array<ArrayBuffer>;
export interface BundleSignature {
    key: PublicKey;
    signature: Uint8Array;
    /** The signature's attributes map, as raw CBOR. */
    attributes: Uint8Array;
}
export interface SignedBundle {
    webBundleId: string;
    signatures: BundleSignature[];
    /** The integrity block with an empty signature list: part of what's signed. */
    stripped: Uint8Array;
    /** The .wbn after the integrity block. */
    bundle: Uint8Array;
}
/** True if the bytes start with the integrity block magic. */
export declare function isSigned(bytes: Uint8Array): boolean;
/** True if the bytes look like an unsigned Web Bundle. */
export declare function isWebBundle(bytes: Uint8Array): boolean;
/** Parses the integrity block. Does not check any signature. */
export declare function parseSignedBundle(bytes: Uint8Array): SignedBundle;
/** The .wbn inside a signed bundle, or the bytes as they are if unsigned. */
export declare function innerBundle(bytes: Uint8Array): Uint8Array;
/** The bytes a signature covers. */
export declare function dataToBeSigned(bundleHash: Uint8Array, stripped: Uint8Array, attributes: Uint8Array): Uint8Array;
export declare function sha512(bytes: Uint8Array): Promise<Uint8Array>;
/** Decompresses a 33-byte P-256 point to the 65-byte uncompressed form. */
export declare function decompressP256(raw: Uint8Array): Uint8Array;
/** DER ECDSA-Sig-Value to raw r||s (64 bytes). Raw input passes through. */
export declare function derToRaw(sig: Uint8Array): Uint8Array;
/**
 * Checks every signature against the bundle. Throws unless all of them are
 * valid. Returns the signing keys as "ed25519:<base64url>" strings. Says
 * nothing about whether the keys may sign for the bundle's id.
 */
export declare function verifySignatures(signed: SignedBundle): Promise<string[]>;
/** Something that can sign: a WebCrypto key pair, or a Node key in the CLI. */
export interface Signer {
    key: PublicKey;
    sign(data: Uint8Array): Promise<Uint8Array>;
}
/** Wraps an Ed25519 WebCrypto private key (extractable or not). */
export declare function webCryptoSigner(privateKey: CryptoKey, publicRaw: Uint8Array): Signer;
/** Signs a .wbn (or re-signs a .swbn's inner bundle) into a .swbn. */
export declare function signBundle(bytes: Uint8Array, webBundleId: string, signers: Signer[]): Promise<Uint8Array>;
