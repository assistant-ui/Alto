// SHA-1 a part at a time, for a pack made as it's sent (fetch.ts): its checksum is the SHA-1 of every byte before it,
// and WebCrypto's digest takes its input whole.

export class Sha1 {
  #h = new Int32Array([0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476, 0xc3d2e1f0 | 0]);
  #w = new Int32Array(80);
  /** Bytes not yet a whole block. */
  #block = new Uint8Array(64);
  #held = 0;
  #length = 0;

  update(data: Uint8Array): this {
    this.#length += data.byteLength;
    let at = 0;
    if (this.#held) {
      const take = Math.min(64 - this.#held, data.byteLength);
      this.#block.set(data.subarray(0, take), this.#held);
      this.#held += take;
      at = take;
      if (this.#held < 64) return this;
      this.#compress(this.#block, 0);
      this.#held = 0;
    }
    for (; at + 64 <= data.byteLength; at += 64) this.#compress(data, at);
    if (at < data.byteLength) {
      this.#block.set(data.subarray(at));
      this.#held = data.byteLength - at;
    }
    return this;
  }

  digest(): Uint8Array {
    const bits = this.#length * 8;
    const tail = new Uint8Array(this.#held < 56 ? 64 : 128);
    tail.set(this.#block.subarray(0, this.#held));
    tail[this.#held] = 0x80;
    const view = new DataView(tail.buffer);
    view.setUint32(tail.byteLength - 8, Math.floor(bits / 2 ** 32));
    view.setUint32(tail.byteLength - 4, bits >>> 0);
    for (let at = 0; at < tail.byteLength; at += 64) this.#compress(tail, at);
    const out = new Uint8Array(20);
    const o = new DataView(out.buffer);
    for (let i = 0; i < 5; i++) o.setInt32(i * 4, this.#h[i]);
    return out;
  }

  #compress(b: Uint8Array, at: number) {
    const w = this.#w;
    for (let i = 0; i < 16; i++, at += 4) w[i] = (b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3];
    for (let i = 16; i < 80; i++) {
      const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16];
      w[i] = (x << 1) | (x >>> 31);
    }
    const h = this.#h;
    let a = h[0];
    let bb = h[1];
    let c = h[2];
    let d = h[3];
    let e = h[4];
    for (let i = 0; i < 80; i++) {
      const f = i < 20 ? ((bb & c) | (~bb & d)) + 0x5a827999 : i < 40 ? (bb ^ c ^ d) + 0x6ed9eba1 : i < 60 ? ((bb & c) | (bb & d) | (c & d)) - 0x70e44324 : (bb ^ c ^ d) - 0x359d3e2a;
      const t = (((a << 5) | (a >>> 27)) + f + e + w[i]) | 0;
      e = d;
      d = c;
      c = (bb << 30) | (bb >>> 2);
      bb = a;
      a = t;
    }
    h[0] = (h[0] + a) | 0;
    h[1] = (h[1] + bb) | 0;
    h[2] = (h[2] + c) | 0;
    h[3] = (h[3] + d) | 0;
    h[4] = (h[4] + e) | 0;
  }
}
