// The values env.appos's platform calls carry between a boxed LiveWorker and its host (box.ts boxPlatform, box-entry.ts),
// as JSON: bytes, dates, undefined and numbers JSON has no word for as tagged objects. Any view of bytes but a
// Uint8Array (a DataView, a Float64Array) comes back as a Uint8Array of its bytes. Each side reads the other's as
// JSON and nothing more, so a box can send its host no value the host didn't expect. Run in the box as it is too.

/**
 * env.appos's platform calls (workers/cloud/runtime.ts RUNTIME), by name: what a box may ask its host. boxPlatform
 * offers no others and box-entry.ts makes no others; a call RUNTIME makes that this list lacks never reaches a box.
 */
export const PLATFORM_CALLS: readonly string[] = [
  "profiles",
  "people",
  "members",
  "webhookUrl",
  "signUrl",
  "sealKey",
  "oauthClient",
  "schedule",
  "cancelSchedule",
  "notify",
  "removeNotification",
  "connections",
  "hostCall",
  "blobPut",
  "blobHead",
  "blobPart",
  "blobDelete",
  "blobList",
];

const TAG = "$appos";
const MAX_DEPTH = 64;

/** `value` as JSON can carry it. Throws on what has no form here (a Map, a function, a class's instance, a cycle). */
export function toWire(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) throw new TypeError(`A value nested past ${MAX_DEPTH} levels can't cross between a box and its host.`);
  if (value === undefined) return { [TAG]: "undefined" };
  if (value === null || typeof value === "boolean" || typeof value === "string") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : { [TAG]: "number", value: String(value) };
  if (value instanceof ArrayBuffer) return { [TAG]: "ArrayBuffer", base64: base64Of(new Uint8Array(value)) };
  if (ArrayBuffer.isView(value)) return { [TAG]: "Uint8Array", base64: base64Of(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)) };
  if (value instanceof Date) return { [TAG]: "Date", time: Number.isNaN(value.getTime()) ? null : value.getTime() };
  if (Array.isArray(value)) return value.map((v) => toWire(v, depth + 1));
  const proto: unknown = typeof value === "object" ? Object.getPrototypeOf(value) : undefined;
  if (proto === Object.prototype || proto === null) {
    const entries = Object.entries(value as object).map(([k, v]) => [k, toWire(v, depth + 1)] as const);
    return Object.hasOwn(value as object, TAG) ? { [TAG]: "object", entries } : Object.fromEntries(entries);
  }
  throw new TypeError(`A ${describe(value)} can't cross between a box and its host: only JSON, bytes, dates and undefined do.`);
}

/** What toWire made, back. Throws on anything toWire doesn't make. */
export function fromWire(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) throw new TypeError(`A value nested past ${MAX_DEPTH} levels can't cross between a box and its host.`);
  if (value === null || typeof value === "boolean" || typeof value === "string" || typeof value === "number") return value;
  if (Array.isArray(value)) return value.map((v) => fromWire(v, depth + 1));
  if (typeof value !== "object") throw new TypeError("That isn't a value a box and its host send.");
  const o = value as Record<string, unknown>;
  if (!Object.hasOwn(o, TAG)) return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, fromWire(v, depth + 1)]));
  const tag = o[TAG];
  if (tag === "undefined") return undefined;
  if (tag === "number" && (o.value === "NaN" || o.value === "Infinity" || o.value === "-Infinity")) return Number(o.value);
  if (tag === "ArrayBuffer" && typeof o.base64 === "string") return bytesOf(o.base64).buffer;
  if (tag === "Uint8Array" && typeof o.base64 === "string") return bytesOf(o.base64);
  if (tag === "Date" && (typeof o.time === "number" || o.time === null)) return new Date(o.time ?? NaN);
  if (tag === "object" && Array.isArray(o.entries)) {
    return Object.fromEntries(
      o.entries.map((entry: unknown) => {
        if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== "string") throw new TypeError("That isn't an object's entry.");
        return [entry[0], fromWire(entry[1], depth + 1)];
      }),
    );
  }
  throw new TypeError(`${JSON.stringify(tag)} isn't a value a box and its host send.`);
}

function describe(value: unknown): string {
  const name = typeof value === "object" && value !== null ? (value as { constructor?: { name?: unknown } }).constructor?.name : undefined;
  return typeof name === "string" && name !== "" ? name : typeof value;
}

function base64Of(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function bytesOf(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
