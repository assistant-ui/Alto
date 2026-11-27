// The part of pako 1 (isomorphic-git's zlib, so already in the bundle) that
// pack.ts uses. pako 1 ships no types. Its streaming inflater says where a
// zlib stream ended (strm.avail_in), which walking a pack needs and fflate's
// doesn't say.
declare module "pako" {
  class Inflate {
    constructor(options?: { windowBits?: number; chunkSize?: number });
    /** Inflates `data`, calling onData with each part out and onEnd(status) at the stream's end or an error. */
    push(data: Uint8Array, mode: boolean): boolean;
    onData: (chunk: Uint8Array) => void;
    onEnd: (status: number) => void;
    ended: boolean;
    strm: { avail_in: number; msg?: string };
  }
  const pako: { Inflate: typeof Inflate };
  export default pako;
}
