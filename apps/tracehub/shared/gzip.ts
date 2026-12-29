// gzip both ways, in the page and in the LiveWorker: stored sessions, the CLI's uploads and the page's reads.

const collect = async (stream: ReadableStream<Uint8Array>, max = Infinity): Promise<Uint8Array | undefined> => {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
};

const through = (bytes: Uint8Array, stream: CompressionStream | DecompressionStream) =>
  new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(stream as unknown as TransformStream<Uint8Array, Uint8Array>);

export async function gzip(text: string): Promise<Uint8Array> {
  return (await collect(through(new TextEncoder().encode(text), new CompressionStream("gzip"))))!;
}

/** The text, or undefined when it unzips to more than `max` bytes. */
export async function gunzip(bytes: Uint8Array, max = Infinity): Promise<string | undefined> {
  const out = await collect(through(bytes, new DecompressionStream("gzip")), max);
  return out && new TextDecoder().decode(out);
}
