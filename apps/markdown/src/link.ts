// Old file links: a document that travels in its link,
// <appOS>/a/<DID>/<name>#d=<data>, the Markdown deflated and base64url-encoded.
// Copy link makes live files now (/f/<id>#k=<key>, appos.shareFile()); this
// only reads the links shared before, so they keep opening.

function fromBase64url(text: string): Uint8Array {
  const bin = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function pipe(bytes: Uint8Array, stream: DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

/** At most 1 MB of Markdown out of a link. */
export async function decodeDoc(data: string): Promise<string> {
  const bytes = await pipe(fromBase64url(data), new DecompressionStream("deflate-raw"));
  if (bytes.length > 1024 * 1024) throw new Error("This document is too large.");
  return new TextDecoder().decode(bytes);
}
