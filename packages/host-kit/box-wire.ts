// The values env.alto's platform calls carry between a boxed LiveWorker and its host (boxPlatform, and the box's main module):
// a line of JSON, with bytes, dates, undefined and numbers JSON has no word for as tagged objects, then the bytes
// themselves, one after another, as they are. In base64 in the JSON, each MB an app saved left 5 MB of garbage in its
// box, which a few parts at once took past its memory limit. Any view of bytes but a Uint8Array (a DataView, a
// Float64Array) comes back as a Uint8Array of its bytes. Each side reads the other's as JSON and bytes and nothing more,
// so a box can send its host no value the host didn't expect. Run in the box as it is too.

/**
 * env.alto's platform calls (the cloud's RUNTIME), by name: what a box may ask its host. boxPlatform
 * offers no others and the box's main module makes no others; a call RUNTIME makes that this list lacks never reaches a box.
 */
export const PLATFORM_CALLS: readonly string[] = [
  "profiles",
  "people",
  "members",
  "webhookUrl",
  "signUrl",
  "sealKey",
  "oauthToken",
  "oauthKeep",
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

/** A box's way to its host's platform (BOX_PLATFORM). */
export type Binding = { fetch(input: string, init?: RequestInit): Promise<Response> };

/**
 * The last change to an attachment sent. They go one at a time: fetch copies a part a few times more, and eight at once took
 * a box past its memory limit. A delete waits its turn too, or it would overtake the save before it.
 */
let changing: Promise<unknown> = Promise.resolve();

/** Makes the platform call `name` from a box, and answers what the host did. Throws the host's error. A box's main module, any host's, calls this. */
export async function ask(binding: Binding, name: string, args: unknown[]): Promise<unknown> {
  // Made now, whenever it goes: the app may write over its bytes once the call returns.
  const body = toBody(args);
  const send = () => binding.fetch(`http://alto.invalid/${name}`, { method: "POST", body });
  const response = await (name === "blobPut" || name === "blobDelete" ? (changing = changing.then(send, send)) : send());
  if (response.ok) return fromBody(await response.bytes());
  const answer: unknown = await response.json();
  if (typeof answer === "object" && answer !== null && "error" in answer && typeof answer.error === "string") throw new Error(answer.error);
  throw new Error(`The host answered the platform's ${name} with ${response.status} and no result.`);
}

const TAG = "$alto";
const MAX_DEPTH = 64;

/** `value` as a body. Throws on what has no form here (a Map, a function, a class's instance, a cycle). */
export function toBody(value: unknown): Uint8Array<ArrayBuffer> {
  const bytes: Uint8Array[] = [];
  const json = JSON.stringify(toWire(value, bytes));
  return Buffer.concat([Buffer.from(`${json}\n`), ...bytes]);
}

/** What toBody made, back. Throws on anything toBody doesn't make. */
export function fromBody(body: Uint8Array): unknown {
  const line = body.indexOf(10) + 1 || body.byteLength;
  const bytes = { rest: body.subarray(line) };
  const value = fromWire(JSON.parse(new TextDecoder().decode(body.subarray(0, line))), bytes);
  if (bytes.rest.byteLength > 0) throw new TypeError("Those are more bytes than the values a box and its host sent have.");
  return value;
}

/** `value` as JSON can carry it, its bytes added to `bytes`. */
function toWire(value: unknown, bytes: Uint8Array[], depth = 0): unknown {
  if (depth > MAX_DEPTH) throw new TypeError(`A value nested past ${MAX_DEPTH} levels can't cross between a box and its host.`);
  if (value === undefined) return { [TAG]: "undefined" };
  if (value === null || typeof value === "boolean" || typeof value === "string") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : { [TAG]: "number", value: String(value) };
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
    bytes.push(ArrayBuffer.isView(value) ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength) : new Uint8Array(value));
    return { [TAG]: ArrayBuffer.isView(value) ? "Uint8Array" : "ArrayBuffer", size: value.byteLength };
  }
  if (value instanceof Date) return { [TAG]: "Date", time: Number.isNaN(value.getTime()) ? null : value.getTime() };
  if (Array.isArray(value)) return value.map((v) => toWire(v, bytes, depth + 1));
  const proto: unknown = typeof value === "object" ? Object.getPrototypeOf(value) : undefined;
  if (proto === Object.prototype || proto === null) {
    const entries = Object.entries(value as object).map(([k, v]) => [k, toWire(v, bytes, depth + 1)] as const);
    return Object.hasOwn(value as object, TAG) ? { [TAG]: "object", entries } : Object.fromEntries(entries);
  }
  throw new TypeError(`A ${describe(value)} can't cross between a box and its host: only JSON, bytes, dates and undefined do.`);
}

/** What toWire made, back, its bytes taken off the front of `bytes`. */
function fromWire(value: unknown, bytes: { rest: Uint8Array }, depth = 0): unknown {
  if (depth > MAX_DEPTH) throw new TypeError(`A value nested past ${MAX_DEPTH} levels can't cross between a box and its host.`);
  if (value === null || typeof value === "boolean" || typeof value === "string" || typeof value === "number") return value;
  if (Array.isArray(value)) return value.map((v) => fromWire(v, bytes, depth + 1));
  if (typeof value !== "object") throw new TypeError("That isn't a value a box and its host send.");
  const o = value as Record<string, unknown>;
  if (!Object.hasOwn(o, TAG)) return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, fromWire(v, bytes, depth + 1)]));
  const tag = o[TAG];
  if (tag === "undefined") return undefined;
  if (tag === "number" && (o.value === "NaN" || o.value === "Infinity" || o.value === "-Infinity")) return Number(o.value);
  if ((tag === "ArrayBuffer" || tag === "Uint8Array") && Number.isInteger(o.size) && (o.size as number) >= 0 && (o.size as number) <= bytes.rest.byteLength) {
    // A copy: what it is given to may keep it, or read its whole buffer.
    const own = new Uint8Array(bytes.rest.subarray(0, o.size as number));
    bytes.rest = bytes.rest.subarray(o.size as number);
    return tag === "ArrayBuffer" ? own.buffer : own;
  }
  if (tag === "Date" && (typeof o.time === "number" || o.time === null)) return new Date(o.time ?? NaN);
  if (tag === "object" && Array.isArray(o.entries)) {
    return Object.fromEntries(
      o.entries.map((entry: unknown) => {
        if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== "string") throw new TypeError("That isn't an object's entry.");
        return [entry[0], fromWire(entry[1], bytes, depth + 1)];
      }),
    );
  }
  throw new TypeError(`${JSON.stringify(tag)} isn't a value a box and its host send.`);
}

function describe(value: unknown): string {
  const name = typeof value === "object" && value !== null ? (value as { constructor?: { name?: unknown } }).constructor?.name : undefined;
  return typeof name === "string" && name !== "" ? name : typeof value;
}
