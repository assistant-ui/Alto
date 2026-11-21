export type CborValue = number | bigint | boolean | null | string | Uint8Array | CborValue[] | Map<CborValue, CborValue>;
export interface CborItem {
    value: CborValue;
    start: number;
    end: number;
    /** For arrays and maps: the items inside, with their byte ranges. */
    items?: CborItem[];
}
export declare class CborError extends Error {
}
/** Reads one CBOR item at `offset`. Trailing bytes are left alone. */
export declare function readCbor(bytes: Uint8Array, offset?: number): CborItem;
/** Decodes a whole buffer that must hold exactly one CBOR item. */
export declare function decodeCbor(bytes: Uint8Array): CborValue;
/** Encodes a value as deterministic CBOR. */
export declare function encodeCbor(value: CborValue): Uint8Array;
