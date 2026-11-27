// The part of pako 1 (isomorphic-git's zlib, so already in the bundle) that
// pack.ts uses: its port of zlib's own inflate(), which says where a zlib
// stream ended (next_in), which walking a pack needs and fflate's doesn't say,
// and stops at the end of each deflate block when asked (Z_BLOCK), which its
// Inflate class never asks. pako 1 ships no types.
declare module "pako/lib/zlib/zstream.js" {
  /** zlib's z_stream: the input and output, where each is, and what it has read and made so far. */
  export default class ZStream {
    input: Uint8Array;
    next_in: number;
    avail_in: number;
    total_in: number;
    output: Uint8Array;
    next_out: number;
    avail_out: number;
    total_out: number;
    msg: string;
    /** As zlib's: 128 set when it stopped at the end of a block (Z_BLOCK). */
    data_type: number;
    /** The part of inflate's state pack.ts sets after a reset: the window, its size, how much of it is held, where next. */
    state: { window: Uint8Array | null; wsize: number; whave: number; wnext: number };
  }
}

declare module "pako/lib/zlib/inflate.js" {
  import type ZStream from "pako/lib/zlib/zstream.js";
  const zlib: {
    inflateInit2(strm: ZStream, windowBits: number): number;
    /** Starts the stream again for another zlib stream, keeping its window. */
    inflateReset(strm: ZStream): number;
    inflate(strm: ZStream, flush: number): number;
  };
  export default zlib;
}
