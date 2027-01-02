// The size of a large packet, said before the packet itself: a browser tells a page nothing of a message until all of it is
// there, so on a slow line the page knows by it how long to wait. As Statewire's own host and StatewireWebsocket do it
// (statewire 0.39.4, wire/size.ts and transports/ws.ts): a page asks for it in its first frame's headers, and each packet
// above ANNOUNCE_ABOVE bytes then comes right after {"bytes": n}.
export const PACKET_SIZE = "statewire-packet-size";
const ANNOUNCE_ABOVE = 64 * 1024;

const encoder = new TextEncoder();

/** What goes out before `packet` to a page that asked, if anything. */
export function announcement(packet: string | number): string | undefined {
  if (typeof packet === "string" && packet.length * 3 <= ANNOUNCE_ABOVE) return undefined;
  // Encoded only to be counted: a loop over the letters holds up everything else on the host for a tenth of a second on 10 MB.
  const bytes = typeof packet === "number" ? packet : encoder.encode(packet).byteLength;
  return bytes > ANNOUNCE_ABOVE ? JSON.stringify({ bytes }) : undefined;
}

/** The size `message` announces, if that is what it is. */
export function announcedBytes(message: string): number | undefined {
  return /^\{"bytes":\d{1,15}\}$/.test(message) ? Number(message.slice(9, -1)) : undefined;
}
