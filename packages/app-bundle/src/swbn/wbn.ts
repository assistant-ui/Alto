// Zero-dependency Web Bundle (version b2) reader on top of cbor.ts.
// Shared by the sandbox (boot page, service worker), dashboard, @alto-os/shell, and Node.
import { decodeCbor, readCbor, type CborItem } from "./cbor.ts";

/** A bundle URL's path: what a file is listed and served under. */
export function pathOfUrl(url: string, base = "/"): string {
  return new URL(url, new URL(base, "https://bundle.invalid/")).pathname;
}

export interface WbnResponse {
  /** The URL as the index writes it. */
  url: string;
  path: string;
  status: number;
  headers: Record<string, string>;
  /** Payload position, from the start of the .wbn. */
  offset: number;
  length: number;
}

interface WbnExchange extends WbnResponse {
  /** Zero-copy view of the response payload inside the .wbn buffer. */
  body: Uint8Array;
}

export interface WbnReader {
  primary?: string;
  responses: WbnExchange[];
  byPath: Map<string, WbnExchange>;
}

/** Every response of a b2 .wbn with its payload's position, slice, and the primary path. */
export function readWbn(wbn: Uint8Array): WbnReader {
  const top = readCbor(wbn);
  const parts = top.items ?? [];
  if (!Array.isArray(top.value) || parts.length !== 5) {
    throw new Error("Only version b2 Web Bundles are supported.");
  }
  const names = decodeCbor(parts[2].value as Uint8Array);
  const sections = parts[3].items ?? [];
  if (!Array.isArray(names) || names.length !== sections.length * 2) {
    throw new Error("The bundle's sections don't match their lengths.");
  }
  const section = (name: string): CborItem | undefined => {
    const i = names.indexOf(name);
    return i >= 0 && i % 2 === 0 ? sections[i / 2] : undefined;
  };
  const index = section("index");
  const responses = section("responses");
  if (!(index?.value instanceof Map) || !responses?.items) {
    throw new Error("The bundle has no index or responses.");
  }
  const byOffset = new Map<number, CborItem>(responses.items.map((r) => [r.start - responses.start, r]));
  const text = new TextDecoder();
  const out: WbnExchange[] = [];
  const byPath = new Map<string, WbnExchange>();
  for (const [url, at] of index.value) {
    if (typeof url !== "string" || !Array.isArray(at) || typeof at[0] !== "number") {
      throw new Error("Bad index entry.");
    }
    const r = byOffset.get(at[0]);
    const [head, body] = r?.items ?? [];
    if (!head || !body || !(head.value instanceof Uint8Array) || !(body.value instanceof Uint8Array)) {
      throw new Error(`No response for ${url}.`);
    }
    const fields = decodeCbor(head.value);
    if (!(fields instanceof Map)) throw new Error(`Bad headers for ${url}.`);
    const headers: Record<string, string> = {};
    let status = 200;
    for (const [k, v] of fields) {
      if (!(k instanceof Uint8Array) || !(v instanceof Uint8Array)) throw new Error(`Bad headers for ${url}.`);
      const name = text.decode(k);
      if (name === ":status") status = Number(text.decode(v));
      else headers[name] = text.decode(v);
    }
    const offset = body.end - body.value.length;
    const exchange: WbnExchange = {
      url,
      path: pathOfUrl(url),
      status,
      headers,
      offset,
      length: body.value.length,
      body: wbn.subarray(offset, offset + body.value.length),
    };
    out.push(exchange);
    byPath.set(exchange.path, exchange);
  }
  const primary = section("primary")?.value;
  return { primary: typeof primary === "string" ? pathOfUrl(primary) : undefined, responses: out, byPath };
}

/** The path a .wbn opens on: its primary URL's, else "/" when it has one, else "/index.html". */
export function primaryPath({ primary, byPath }: Pick<ReturnType<typeof readWbn>, "primary" | "byPath">): string {
  return primary ?? (byPath.has("/") ? "/" : "/index.html");
}

/** A reader of a .wbn's text files by path (those answered 200), for findManifest and its kin. */
export function wbnText({ byPath }: Pick<ReturnType<typeof readWbn>, "byPath">): (path: string) => string | undefined {
  return (path) => {
    const res = byPath.get(path);
    return res?.status === 200 ? new TextDecoder().decode(res.body) : undefined;
  };
}
