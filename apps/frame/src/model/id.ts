const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";

/** A random 16-character id, unique enough for peers to create nodes without coordinating. */
export function newId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let id = "";
  for (const byte of bytes) id += ALPHABET[byte % ALPHABET.length];
  return id;
}
