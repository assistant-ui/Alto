// The key id scripts/worker-key.mjs gives a fresh key. Accounts takes kids
// matching [A-Za-z0-9._-]{8,64}, so an origin client names its keys by host,
// anything else outside that set becomes "-", and the name is cut to leave
// room for the date and a random tail.

/** Whether the client id is an origin (`https://riff.assistant-ui.com`). */
export function isOriginClient(client) {
  try {
    return new URL(client).origin === client;
  } catch {
    return false;
  }
}

export function keyId(client) {
  const tail = `-${new Date().toISOString().slice(0, 10)}-${crypto.randomUUID().slice(0, 8)}`;
  const name = (isOriginClient(client) ? new URL(client).host : client)
    .replace(/[^A-Za-z0-9._-]/g, "-")
    .slice(0, 64 - tail.length);
  return `${name}${tail}`;
}
