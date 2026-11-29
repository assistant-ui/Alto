import { i as sanitizeAiOptions, n as plainAiError, r as plainPart, t as AiError } from "./chunks/ai-call.js";
import { useEffect, useRef, useState } from "react";
import { Bundle } from "wbn";
import { jsx, jsxs } from "react/jsx-runtime";
// src/lib/swbn/keys.ts
var BASE32 = "abcdefghijklmnopqrstuvwxyz234567";
/** RFC 4648 base32, lowercase, no padding. */
function base32(bytes) {
	let bits = 0;
	let value = 0;
	let out = "";
	for (const b of bytes) {
		value = (value << 8 | b) & 65535;
		bits += 8;
		while (bits >= 5) {
			out += BASE32[value >>> bits - 5 & 31];
			bits -= 5;
		}
	}
	if (bits > 0) out += BASE32[value << 5 - bits & 31];
	return out;
}
function toBase64Url(bytes) {
	let binary = "";
	for (const b of bytes) binary += String.fromCharCode(b);
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function formatKey(key) {
	return `${key.type}:${toBase64Url(key.raw)}`;
}
async function sha256(bytes) {
	return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}
new Map([...BASE32].map((c, i) => [c, i]));
var B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
var B58_INDEX = new Map([...B58].map((c, i) => [c, BigInt(i)]));
function base58btc(bytes) {
	let n = bytes.reduce((acc, b) => acc << 8n | BigInt(b), 0n);
	let out = "";
	while (n > 0n) {
		out = B58[Number(n % 58n)] + out;
		n /= 58n;
	}
	for (const b of bytes) {
		if (b !== 0) break;
		out = "1" + out;
	}
	return out;
}
function fromBase58btc(text) {
	if (text.length === 0 || text.length > 200) return void 0;
	let n = 0n;
	for (const c of text) {
		const v = B58_INDEX.get(c);
		if (v === void 0) return void 0;
		n = n * 58n + v;
	}
	const out = [];
	while (n > 0n) {
		out.unshift(Number(n & 255n));
		n >>= 8n;
	}
	for (const c of text) {
		if (c !== "1") break;
		out.unshift(0);
	}
	return Uint8Array.from(out);
}
/** Multicodec prefixes for public keys in Multikey / did:key form. */
var ED25519_PUB = [237, 1];
var P256_PUB = [128, 36];
/** "z6Mk…" (Ed25519) or "zDn…" (P-256, compressed) multibase to a key. */
function parseMultikey(text) {
	if (typeof text !== "string" || !text.startsWith("z")) return void 0;
	const bytes = fromBase58btc(text.slice(1));
	if (!bytes) return void 0;
	const has = (p) => p.every((x, i) => bytes[i] === x);
	if (has(ED25519_PUB) && bytes.length === 34) return {
		type: "ed25519",
		raw: bytes.slice(2)
	};
	if (has(P256_PUB) && bytes.length === 35 && (bytes[2] === 2 || bytes[2] === 3)) return {
		type: "ecdsa-p256",
		raw: bytes.slice(2)
	};
}
function toMultikey(key) {
	const prefix = key.type === "ed25519" ? ED25519_PUB : P256_PUB;
	return `z${base58btc(Uint8Array.from([...prefix, ...key.raw]))}`;
}
// src/lib/swbn/identity.ts
var DNS_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
var PATH_SEGMENT = /^(?:[A-Za-z0-9._~-]|%[0-9A-F]{2})+$/;
/** Hosts that name private or special-use networks (RFC 6761 and friends). */
var SPECIAL_HOST = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|home\.arpa|onion|invalid|test|alt)$/;
var PLC = /^did:plc:[a-z2-7]{24}$/;
/** True for a public hostname: 2+ lowercase DNS labels, not an IP. */
function isPublicHostname(host) {
	if (host.length > 253) return false;
	const labels = host.split(".");
	return labels.length >= 2 && labels.every((l) => DNS_LABEL.test(l)) && !/^[0-9]+$/.test(labels[labels.length - 1]);
}
/** The did:key for an Ed25519 public key. */
function didKeyFor(raw) {
	return `did:key:${toMultikey({
		type: "ed25519",
		raw
	})}`;
}
function parseDidWeb(id) {
	const parts = id.slice(8).split(":");
	const host = parts[0];
	if (!isPublicHostname(host) || SPECIAL_HOST.test(host)) return void 0;
	const path = parts.slice(1);
	if (path.some((s) => !PATH_SEGMENT.test(s) || s === "." || s === "..")) return void 0;
	for (const m of path.join("").matchAll(/%([0-9A-F]{2})/g)) if (/[A-Za-z0-9._~-]/.test(String.fromCharCode(parseInt(m[1], 16)))) return void 0;
	return {
		method: "web",
		id,
		host,
		path,
		url: `https://${host}/${path.length ? `${path.join("/")}/did.json` : ".well-known/did.json"}`
	};
}
/** Parses a DID this sandbox can run, or returns undefined. */
function parseDid(id) {
	if (typeof id !== "string" || id.length > 2048) return void 0;
	if (id.startsWith("did:key:")) {
		const key = parseMultikey(id.slice(8));
		if (key?.type !== "ed25519" || didKeyFor(key.raw) !== id) return void 0;
		return {
			method: "key",
			id,
			key
		};
	}
	if (id.startsWith("did:web:")) return parseDidWeb(id);
	if (PLC.test(id)) return {
		method: "plc",
		id,
		url: `https://plc.directory/${id}`
	};
}
new RegExp(`^[a-z2-7]{52}$`);
/** The origin label a DID runs on. */
async function labelForId(id) {
	if (!parseDid(id)) throw new Error(`Not a supported DID: ${id}`);
	return base32(await sha256(new TextEncoder().encode(id))).slice(0, 52);
}
/**
* The origin label of an app served from a URL (decision 17): the same
* hash as a DID's, of its normalized URL (src/lib/remote.ts). A URL starts
* with "https:" or "http:", a DID with "did:", so the two never collide.
*/
async function labelForUrl(base) {
	if (!/^https?:\/\//.test(base)) throw new Error(`Not an app URL: ${base}`);
	return base32(await sha256(new TextEncoder().encode(base))).slice(0, 52);
}
/**
* The identity of an unsigned .wbn served at `raw` (appos-host embeds): its
* URL without query or fragment. Only https, or http on localhost for dev;
* its origin label is labelForUrl of it. Undefined if not allowed.
*/
function bundleUrlId(raw) {
	if (typeof raw !== "string" || raw.length > 2048) return void 0;
	let u;
	try {
		u = new URL(raw);
	} catch {
		return;
	}
	const local = u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]";
	if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return void 0;
	if (u.username || u.password) return void 0;
	return `${u.origin}${u.pathname}`;
}
// src/lib/swbn/cbor.ts
var MAX_DEPTH = 16;
var CborError = class extends Error {};
function head(bytes, at) {
	if (at >= bytes.length) throw new CborError("CBOR: unexpected end of data");
	const first = bytes[at];
	const major = first >> 5;
	const info = first & 31;
	if (info < 24) return {
		major,
		arg: BigInt(info),
		next: at + 1
	};
	const size = info === 24 ? 1 : info === 25 ? 2 : info === 26 ? 4 : info === 27 ? 8 : 0;
	if (size === 0) throw new CborError(info === 31 ? "CBOR: indefinite lengths are not allowed" : "CBOR: reserved additional info");
	if (at + 1 + size > bytes.length) throw new CborError("CBOR: unexpected end of data");
	let arg = 0n;
	for (let i = 0; i < size; i++) arg = arg << 8n | BigInt(bytes[at + 1 + i]);
	const min = size === 1 ? 24n : 1n << BigInt(size / 2 * 8);
	if (arg < min) throw new CborError("CBOR: non-minimal integer encoding");
	return {
		major,
		arg,
		next: at + 1 + size
	};
}
function length(arg, bytes, at) {
	if (arg > BigInt(bytes.length - at)) throw new CborError("CBOR: length runs past the end");
	return Number(arg);
}
function keyId(v) {
	if (typeof v === "string") return `s:${v}`;
	if (typeof v === "number" || typeof v === "bigint") return `n:${v}`;
	if (v instanceof Uint8Array) return `b:${[...v].join(",")}`;
	return `o:${JSON.stringify(v)}`;
}
function readItem(bytes, at, depth) {
	if (depth > MAX_DEPTH) throw new CborError("CBOR: nested too deeply");
	const { major, arg, next } = head(bytes, at);
	switch (major) {
		case 0: return {
			value: arg <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(arg) : arg,
			start: at,
			end: next
		};
		case 1: {
			const n = -1n - arg;
			return {
				value: n >= BigInt(Number.MIN_SAFE_INTEGER) ? Number(n) : n,
				start: at,
				end: next
			};
		}
		case 2: {
			const len = length(arg, bytes, next);
			return {
				value: bytes.slice(next, next + len),
				start: at,
				end: next + len
			};
		}
		case 3: {
			const len = length(arg, bytes, next);
			let text;
			try {
				text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(next, next + len));
			} catch {
				throw new CborError("CBOR: text is not valid UTF-8");
			}
			return {
				value: text,
				start: at,
				end: next + len
			};
		}
		case 4: {
			const count = length(arg, bytes, next);
			const items = [];
			let pos = next;
			for (let i = 0; i < count; i++) {
				const item = readItem(bytes, pos, depth + 1);
				items.push(item);
				pos = item.end;
			}
			return {
				value: items.map((i) => i.value),
				start: at,
				end: pos,
				items
			};
		}
		case 5: {
			const count = length(arg, bytes, next);
			const items = [];
			const map = /* @__PURE__ */ new Map();
			const seen = /* @__PURE__ */ new Set();
			let pos = next;
			for (let i = 0; i < count; i++) {
				const k = readItem(bytes, pos, depth + 1);
				const v = readItem(bytes, k.end, depth + 1);
				const id = keyId(k.value);
				if (seen.has(id)) throw new CborError("CBOR: duplicate map key");
				seen.add(id);
				map.set(k.value, v.value);
				items.push(k, v);
				pos = v.end;
			}
			return {
				value: map,
				start: at,
				end: pos,
				items
			};
		}
		case 6: throw new CborError("CBOR: tags are not allowed");
		default: {
			const info = bytes[at] & 31;
			if (info === 20) return {
				value: false,
				start: at,
				end: at + 1
			};
			if (info === 21) return {
				value: true,
				start: at,
				end: at + 1
			};
			if (info === 22) return {
				value: null,
				start: at,
				end: at + 1
			};
			throw new CborError("CBOR: floats and other simple values are not allowed");
		}
	}
}
/** Reads one CBOR item at `offset`. Trailing bytes are left alone. */
function readCbor(bytes, offset = 0) {
	return readItem(bytes, offset, 0);
}
// src/lib/swbn/integrity.ts
var MAGIC = Uint8Array.from([
	240,
	159,
	150,
	139,
	240,
	159,
	147,
	166
]);
/**
* "2b\0\0", what Chrome and wbn-sign 0.3.x write and read. (The explainer's
* text says "2\0\0\0"; implementations use 2b.) The only version accepted.
*/
var VERSION = Uint8Array.from([
	50,
	98,
	0,
	0
]);
var ATTRIBUTE_KEY = new Map(Object.entries({
	ed25519: "ed25519PublicKey",
	"ecdsa-p256": "ecdsaP256SHA256PublicKey"
}).map(([t, a]) => [a, t]));
var MAX_SIGNATURES = 8;
/** Web Bundle magic: CBOR array header then "🌐📦" as a byte string. */
var WBN_MAGIC = Uint8Array.from([
	240,
	159,
	140,
	144,
	240,
	159,
	147,
	166
]);
function equal(a, b) {
	return a.length === b.length && a.every((x, i) => x === b[i]);
}
/** True if the bytes start with the integrity block magic. */
function isSigned(bytes) {
	return bytes.length > 10 && bytes[0] === 132 && bytes[1] === 72 && equal(bytes.subarray(2, 10), MAGIC);
}
/** True if the bytes look like an unsigned Web Bundle. */
function isWebBundle(bytes) {
	return bytes.length > 10 && bytes[1] === 72 && equal(bytes.subarray(2, 10), WBN_MAGIC);
}
var FormatError = class extends Error {
	constructor(message) {
		super(`Not a valid signed bundle: ${message}`);
	}
};
/** Parses the integrity block. Does not check any signature. */
function parseSignedBundle(bytes) {
	if (!isSigned(bytes)) throw new FormatError(isWebBundle(bytes) ? "it is an unsigned .wbn" : "no integrity block");
	let block;
	try {
		block = readCbor(bytes);
	} catch (e) {
		throw new FormatError(e instanceof CborError ? e.message : String(e));
	}
	const [magic, version, attributes, signatures] = block.items ?? [];
	if (!Array.isArray(block.value) || block.items.length !== 4) throw new FormatError("integrity block must have 4 parts");
	if (!(magic.value instanceof Uint8Array) || !equal(magic.value, MAGIC)) throw new FormatError("bad magic");
	if (!(version.value instanceof Uint8Array) || !equal(version.value, VERSION)) throw new FormatError("unsupported integrity block version");
	if (!(attributes.value instanceof Map)) throw new FormatError("attributes must be a map");
	const id = attributes.value.get("webBundleId");
	if (typeof id !== "string" || id === "") throw new FormatError("webBundleId missing");
	if (!Array.isArray(signatures.value)) throw new FormatError("signatures must be a list");
	const list = signatures.items;
	if (list.length === 0) throw new FormatError("no signatures");
	if (list.length > MAX_SIGNATURES) throw new FormatError("too many signatures");
	const out = list.map((sig) => {
		const [attrs, value] = sig.items ?? [];
		if (!Array.isArray(sig.value) || sig.items.length !== 2) throw new FormatError("signature must be [attributes, signature]");
		if (!(attrs.value instanceof Map)) throw new FormatError("signature attributes must be a map");
		if (!(value.value instanceof Uint8Array)) throw new FormatError("signature must be bytes");
		const entries = [...attrs.value];
		if (entries.length !== 1 || typeof entries[0][0] !== "string" || !ATTRIBUTE_KEY.has(entries[0][0])) throw new FormatError("each signature needs exactly one ed25519PublicKey or ecdsaP256SHA256PublicKey");
		const [name, raw] = entries[0];
		const type = ATTRIBUTE_KEY.get(name);
		if (!(raw instanceof Uint8Array) || raw.length !== (type === "ed25519" ? 32 : 33)) throw new FormatError(`bad ${name}`);
		return {
			key: {
				type,
				raw
			},
			signature: value.value,
			attributes: bytes.slice(attrs.start, attrs.end)
		};
	});
	const stripped = new Uint8Array(signatures.start + 1);
	stripped.set(bytes.subarray(0, signatures.start));
	stripped[signatures.start] = 128;
	return {
		webBundleId: id,
		signatures: out,
		stripped,
		bundle: bytes.subarray(block.end)
	};
}
function u64(n) {
	const out = /* @__PURE__ */ new Uint8Array(8);
	new DataView(out.buffer).setBigUint64(0, BigInt(n));
	return out;
}
/** The bytes a signature covers. */
function dataToBeSigned(bundleHash, stripped, attributes) {
	const parts = [
		bundleHash,
		stripped,
		attributes
	];
	const out = new Uint8Array(parts.reduce((n, p) => n + 8 + p.length, 0));
	let at = 0;
	for (const p of parts) {
		out.set(u64(p.length), at);
		out.set(p, at + 8);
		at += 8 + p.length;
	}
	return out;
}
async function sha512(bytes) {
	return new Uint8Array(await crypto.subtle.digest("SHA-512", bytes));
}
var P = 115792089210356248762697446949407573530086143415290314195533631308867097853951n;
var B = 41058363725152142129326129780047268409114441015993725554835256314039467401291n;
function modPow(base, exp, mod) {
	let result = 1n;
	base %= mod;
	while (exp > 0n) {
		if (exp & 1n) result = result * base % mod;
		base = base * base % mod;
		exp >>= 1n;
	}
	return result;
}
function bytesToBig(b) {
	return b.reduce((n, x) => n << 8n | BigInt(x), 0n);
}
function bigToBytes(n, len) {
	const out = new Uint8Array(len);
	for (let i = len - 1; i >= 0; i--) {
		out[i] = Number(n & 255n);
		n >>= 8n;
	}
	return out;
}
/** Decompresses a 33-byte P-256 point to the 65-byte uncompressed form. */
function decompressP256(raw) {
	const x = bytesToBig(raw.subarray(1));
	if (x >= P) throw new Error("bad P-256 key");
	const rhs = ((x * x * x - 3n * x + B) % P + P) % P;
	let y = modPow(rhs, 115792089210356248762697446949407573530086143415290314195533631308867097853952n / 4n, P);
	if (y * y % P !== rhs) throw new Error("bad P-256 key");
	if (Number(y & 1n) !== (raw[0] & 1)) y = P - y;
	const out = /* @__PURE__ */ new Uint8Array(65);
	out[0] = 4;
	out.set(bigToBytes(x, 32), 1);
	out.set(bigToBytes(y, 32), 33);
	return out;
}
/** DER ECDSA-Sig-Value to raw r||s (64 bytes). Raw input passes through. */
function derToRaw(sig) {
	try {
		return parseDer(sig);
	} catch (e) {
		if (sig.length === 64) return sig;
		throw e;
	}
}
function parseDer(sig) {
	const fail = () => {
		throw new Error("bad ECDSA signature");
	};
	if (sig[0] !== 48 || sig[1] !== sig.length - 2) fail();
	let at = 2;
	const ints = [];
	for (let i = 0; i < 2; i++) {
		if (sig[at] !== 2) fail();
		const len = sig[at + 1];
		let v = sig.subarray(at + 2, at + 2 + len);
		if (v.length !== len || len === 0) fail();
		while (v.length > 32 && v[0] === 0) v = v.subarray(1);
		if (v.length > 32) fail();
		const padded = /* @__PURE__ */ new Uint8Array(32);
		padded.set(v, 32 - v.length);
		ints.push(padded);
		at += 2 + len;
	}
	if (at !== sig.length) fail();
	const out = /* @__PURE__ */ new Uint8Array(64);
	out.set(ints[0]);
	out.set(ints[1], 32);
	return out;
}
async function verifyOne(key, signature, data) {
	try {
		if (key.type === "ed25519") {
			const k = await crypto.subtle.importKey("raw", key.raw, { name: "Ed25519" }, false, ["verify"]);
			return await crypto.subtle.verify({ name: "Ed25519" }, k, signature, data);
		}
		const k = await crypto.subtle.importKey("raw", decompressP256(key.raw), {
			name: "ECDSA",
			namedCurve: "P-256"
		}, false, ["verify"]);
		return await crypto.subtle.verify({
			name: "ECDSA",
			hash: "SHA-256"
		}, k, derToRaw(signature), data);
	} catch {
		return false;
	}
}
/**
* Checks every signature against the bundle. Throws unless all of them are
* valid. Returns the signing keys as "ed25519:<base64url>" strings. Says
* nothing about whether the keys may sign for the bundle's id.
*/
async function verifySignatures(signed) {
	const hash = await sha512(signed.bundle);
	const keys = [];
	for (const sig of signed.signatures) {
		const data = dataToBeSigned(hash, signed.stripped, sig.attributes);
		if (!await verifyOne(sig.key, sig.signature, data)) throw new Error("The bundle's signature does not match its contents. It may have been changed after signing.");
		keys.push(formatKey(sig.key));
	}
	return keys;
}
// src/lib/bundle-meta.ts
/** Icons bigger than this are skipped; the grid falls back to a monogram. */
var MAX_ICON_BYTES = 262144;
var ICON_TYPES = {
	svg: "image/svg+xml",
	png: "image/png",
	ico: "image/x-icon",
	webp: "image/webp",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif"
};
function pathOf$1(url, base = "/") {
	return new URL(url, new URL(base, "https://bundle.invalid/")).pathname;
}
/** Biggest declared size of an icon; `any` (SVG) wins. */
function iconSize(icon) {
	if (!icon.sizes) return 0;
	return Math.max(...icon.sizes.split(/\s+/).map((s) => s === "any" ? Infinity : Number(s.split("x")[0]) || 0));
}
/**
* Reads the app's name and icon from a Web Bundle. The icon comes from, in
* order: the web app manifest, `<link rel="apple-touch-icon">` or
* `<link rel="icon">` in the primary document, then `/favicon.*`.
* Throws if the bytes are not a Web Bundle.
*/
function readBundleMeta(bytes) {
	const bundle = new Bundle(bytes);
	const byPath = new Map(bundle.urls.map((u) => [pathOf$1(u), u]));
	const get = (path) => {
		const url = byPath.get(path);
		if (!url) return void 0;
		const res = bundle.getResponse(url);
		return res.status === 200 ? res : void 0;
	};
	const text = (path) => {
		const res = get(path);
		return res ? new TextDecoder().decode(res.body) : void 0;
	};
	const primaryPath = pathOf$1(bundle.primaryURL ?? "/");
	const html = text(primaryPath) ?? text("/index.html");
	const doc = html ? new DOMParser().parseFromString(html, "text/html") : void 0;
	const linkHref = (rel) => doc?.querySelector(`link[rel~="${rel}"][href]`)?.getAttribute("href") ?? void 0;
	let manifest;
	let manifestPath;
	for (const candidate of [
		linkHref("manifest") && pathOf$1(linkHref("manifest"), primaryPath),
		"/manifest.webmanifest",
		"/manifest.json"
	]) {
		if (!candidate) continue;
		const json = text(candidate);
		if (!json) continue;
		try {
			manifest = JSON.parse(json);
			manifestPath = candidate;
			break;
		} catch {}
	}
	const iconPaths = [];
	const manifestIcons = (manifest?.icons ?? []).filter((i) => i.src && (!i.purpose || i.purpose.split(/\s+/).includes("any"))).sort((a, b) => iconSize(b) - iconSize(a));
	for (const icon of manifestIcons) iconPaths.push(pathOf$1(icon.src, manifestPath));
	for (const rel of ["apple-touch-icon", "icon"]) {
		const href = linkHref(rel);
		if (href && !href.startsWith("data:")) iconPaths.push(pathOf$1(href, primaryPath));
	}
	iconPaths.push("/favicon.svg", "/favicon.png", "/favicon.ico");
	let icon;
	for (const path of iconPaths) {
		const res = get(path);
		if (!res || res.body.length === 0 || res.body.length > MAX_ICON_BYTES) continue;
		const ext = path.split(".").pop()?.toLowerCase() ?? "";
		const type = res.headers["content-type"]?.split(";")[0] || ICON_TYPES[ext];
		if (!type?.startsWith("image/")) continue;
		icon = `data:${type};base64,${toBase64(res.body)}`;
		break;
	}
	return {
		name: manifest?.short_name?.trim() || manifest?.name?.trim() || doc?.title.trim() || void 0,
		icon
	};
}
function toBase64(bytes) {
	let binary = "";
	for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
	return btoa(binary);
}
// src/lib/swbn/release.ts
/** Largest build number accepted (fits every store and header). */
var MAX_BUILD = 2 ** 31 - 1;
/** appos.build: a positive integer, or undefined. */
function parseBuild(v) {
	return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= MAX_BUILD ? v : void 0;
}
// src/lib/swbn/manifest.ts
function pathOf(url, base = "/") {
	return new URL(url, new URL(base, "https://bundle.invalid/")).pathname;
}
/** What appos.permissions may list, and the iframe allow feature each delegates. */
var FRAME_PERMISSIONS = { "local-network": "local-network-access" };
/** appos.permissions: the known names, once each; anything else is ignored (a newer appOS may know it). */
function parsePermissions(v) {
	if (!Array.isArray(v)) return void 0;
	const out = [...new Set(v.filter((p) => typeof p === "string" && Object.hasOwn(FRAME_PERMISSIONS, p)))];
	return out.length ? out : void 0;
}
/** A page's path as appos.embeddable lists it: on the app's origin, never the sandbox's own (/__appos/). */
var EMBEDDABLE_PATH = /^\/(?!\/|\\|__appos\/)[^?#\s]{0,255}$/;
/** appos.embeddable: the paths it lists, once each, at most 16; anything else is ignored. */
function parseEmbeddable(v) {
	if (!Array.isArray(v)) return void 0;
	const out = [...new Set(v.filter((p) => typeof p === "string" && EMBEDDABLE_PATH.test(p)))].slice(0, 16);
	return out.length ? out : void 0;
}
/**
* What every app's frame gets: copying (share links and the like) and keeping the screen on while it's in front (a
* dictation, a recipe). Without screen-wake-lock Chrome refuses navigator.wakeLock in the frame by permissions policy.
*/
/** appos.extension: 1 to 16 lowercase letters or digits, no dot. */
var EXTENSION_RE = /^[a-z0-9]{1,16}$/;
var BASE_FRAME_ALLOW = ["clipboard-write", "screen-wake-lock"];
/** The allow features for an app's frame: what it declared (FRAME_PERMISSIONS). */
function frameAllow(permissions) {
	return (permissions ?? []).map((p) => FRAME_PERMISSIONS[p]);
}
var MODULE_PATH = /^(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*\.m?js$/;
var CLASS_NAME = /^[A-Z][A-Za-z0-9_]{0,63}$/;
var HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
var cleanMain = (m) => {
	const main = typeof m === "string" ? m.replace(/^\/+/, "") : void 0;
	return main && MODULE_PATH.test(main) && !main.split("/").includes("..") ? main : void 0;
};
/**
* appos.actors: { Name: { main } }. v1 runs one bundled module per app, so
* every LiveWorker names the same main. Returns the normalized LiveWorkers or an error.
*/
function parseLiveWorkers(v) {
	if (!v || typeof v !== "object" || Array.isArray(v)) return { error: "appos.actors must be { \"Name\": { \"main\": \"worker.js\" } }." };
	const entries = Object.entries(v);
	if (entries.length === 0 || entries.length > 16) return { error: `appos.actors must list 1 to 16 LiveWorker classes.` };
	const liveWorkers = {};
	let main;
	for (const [name, a] of entries) {
		if (!CLASS_NAME.test(name)) return { error: `appos.actors: "${name}" is not a class name, like Board.` };
		const m = cleanMain(a && typeof a === "object" ? a.main : void 0);
		if (!m) return { error: `appos.actors.${name}.main must be a .js path inside the bundle, like worker.js.` };
		if (main !== void 0 && m !== main) return { error: "appos.actors: every LiveWorker class must name the same main module for now." };
		main = m;
		liveWorkers[name] = { main: m };
	}
	return {
		actors: liveWorkers,
		main
	};
}
var ROUTE = /^\/[A-Za-z0-9._~!$&'()*+,;=:@%\[\]\/-]{0,255}$/;
/** appos.server: { main, routes }. Returns it normalized, or an error. */
function parseServer(v) {
	const s = v && typeof v === "object" && !Array.isArray(v) ? v : void 0;
	const main = cleanMain(s?.main);
	if (!main) return { error: "appos.server must be { \"main\": \"server.js\", \"routes\": [\"/api/chat\"] }." };
	const routes = s.routes;
	if (!Array.isArray(routes) || routes.length === 0 || routes.length > 256 || !routes.every((r) => typeof r === "string" && ROUTE.test(r) && !r.split("/").includes(".."))) return { error: `appos.server.routes must list 1 to 256 paths, like "/api/chat".` };
	return {
		main,
		routes: [...new Set(routes)]
	};
}
var OPEN_WEB_DEFAULT_BODY = 1048576;
/** The most the platform streams to a LiveWorker in one request from the open web (the Workers runtime's own cap). */
var OPEN_WEB_MAX_BODY = 104857600;
/** appos.openWeb: true, {} or { maxBody: <bytes> }, the body capped at OPEN_WEB_MAX_BODY. */
function parseOpenWeb(v) {
	if (v === true) return { maxBody: OPEN_WEB_DEFAULT_BODY };
	if (!v || typeof v !== "object" || Array.isArray(v)) return { error: "appos.openWeb must be { \"maxBody\": <bytes> }." };
	const max = v.maxBody;
	if (max === void 0) return { maxBody: OPEN_WEB_DEFAULT_BODY };
	if (!Number.isSafeInteger(max) || max < 1) return { error: "appos.openWeb.maxBody must be a whole number of bytes." };
	return { maxBody: Math.min(max, OPEN_WEB_MAX_BODY) };
}
/** Validates appos.actors, appos.server, appos.network, appos.openWeb and appos.mcp; never throws. */
function parseBackend(appos) {
	const out = {};
	const net = appos.network;
	if (net === void 0 || net === "none") out.network = "none";
	else if (Array.isArray(net) && net.length <= 32 && net.every((h) => typeof h === "string" && HOST.test(h))) out.network = [...new Set(net)];
	else out.backendError = `appos.network must be "none" or a list of up to 32 lowercase host names.`;
	if ("server" in appos) {
		const server = parseServer(appos.server);
		if ("error" in server) {
			out.backendError = server.error;
			return out;
		}
		if (!out.backendError) out.server = server;
	}
	if (!("actors" in appos)) return out;
	const r = parseLiveWorkers(appos.actors);
	if ("error" in r) {
		out.backendError = r.error;
		return out;
	}
	if (!out.backendError) {
		out.backend = {
			main: r.main,
			classes: Object.keys(r.actors)
		};
		out.actors = r.actors;
	}
	if ("openWeb" in appos && !out.backendError) {
		const open = parseOpenWeb(appos.openWeb);
		if ("error" in open) out.backendError = open.error;
		else out.openWeb = open;
	}
	if ("mcp" in appos && !out.backendError) {
		if (appos.mcp === true) out.mcp = true;
		else out.backendError = "appos.mcp must be true: each file serves MCP at its address + /mcp (onMcp).";
	}
	return out;
}
/** A channel name: lowercase, like "beta" or "dev". */
var CHANNEL_NAME = /^[a-z][a-z0-9-]{0,31}$/;
/**
* appos.channels: { name: feed URL }. Malformed entries, and "stable" (that
* is appos.update), are dropped; the URLs are checked when used.
*/
function parseChannels(v) {
	if (!v || typeof v !== "object" || Array.isArray(v)) return void 0;
	const out = {};
	for (const [name, url] of Object.entries(v)) {
		if (Object.keys(out).length >= 8) break;
		if (name === "stable" || !CHANNEL_NAME.test(name)) continue;
		if (typeof url !== "string" || url.length === 0 || url.length > 2048) continue;
		out[name] = url;
	}
	return Object.keys(out).length ? out : void 0;
}
/** Reads the app's manifest from a .wbn: the <link rel=manifest>, else
* /manifest.webmanifest or /manifest.json. */
function readManifest(wbn) {
	const bundle = new Bundle(wbn);
	const byPath = new Map(bundle.urls.map((u) => [pathOf(u), u]));
	const text = (path) => {
		const url = byPath.get(path);
		if (!url) return void 0;
		const res = bundle.getResponse(url);
		return res.status === 200 ? new TextDecoder().decode(res.body) : void 0;
	};
	const primary = pathOf(bundle.primaryURL ?? "/");
	const html = text(primary) ?? text("/index.html") ?? "";
	const candidates = [];
	for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
		const rel = /\brel\s*=\s*["']?([^"'>]+)/i.exec(tag)?.[1] ?? "";
		const href = /\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1];
		if (href && rel.toLowerCase().split(/\s+/).includes("manifest")) candidates.push(pathOf(href, primary));
	}
	candidates.push("/manifest.webmanifest", "/manifest.json");
	for (const path of candidates) {
		const json = text(path);
		if (json === void 0) continue;
		let m;
		try {
			m = JSON.parse(json);
		} catch {
			continue;
		}
		if (!m || typeof m !== "object") continue;
		const out = {};
		if (m.appos && typeof m.appos === "object" && "did" in m.appos) out.did = typeof m.appos.did === "string" ? m.appos.did : JSON.stringify(m.appos.did);
		if (m.appos && typeof m.appos === "object" && typeof m.appos.update === "string") out.update = m.appos.update;
		if (m.appos && typeof m.appos === "object" && m.appos.home === true) out.home = true;
		if (m.appos && typeof m.appos === "object" && m.appos.multiple === true) out.multiple = true;
		if (m.appos && typeof m.appos === "object" && typeof m.appos.extension === "string" && EXTENSION_RE.test(m.appos.extension)) out.extension = m.appos.extension;
		if (m.appos && typeof m.appos === "object" && m.appos.placement === "server") out.placement = "server";
		if (m.appos && typeof m.appos === "object") {
			const permissions = parsePermissions(m.appos.permissions);
			if (permissions) out.permissions = permissions;
			const embeddable = parseEmbeddable(m.appos.embeddable);
			if (embeddable) out.embeddable = embeddable;
		}
		if (m.version !== void 0) out.version = typeof m.version === "string" ? m.version : JSON.stringify(m.version);
		if (m.appos && typeof m.appos === "object" && "build" in m.appos) {
			const build = parseBuild(m.appos.build);
			if (build === void 0) out.buildError = "appos.build must be a whole number from 1 to 2147483647.";
			else out.build = build;
		}
		if (m.appos && typeof m.appos === "object" && "channels" in m.appos) {
			const channels = parseChannels(m.appos.channels);
			if (channels) out.channels = channels;
		}
		if (m.appos && typeof m.appos === "object" && ("actors" in m.appos || "server" in m.appos || "network" in m.appos)) Object.assign(out, parseBackend(m.appos));
		return out;
	}
	return {};
}
// src/lib/color-scheme.ts
var COLOR_SCHEME_MESSAGE = "appos:color-scheme";
function isColorScheme(value) {
	return value === "light" || value === "dark";
}
function colorSchemeMessage(scheme) {
	return {
		type: COLOR_SCHEME_MESSAGE,
		scheme
	};
}
var DARK_QUERY = "(prefers-color-scheme: dark)";
/** "system" as this page sees it now: its own prefers-color-scheme. */
function resolveColorScheme(preference) {
	if (isColorScheme(preference)) return preference;
	return typeof matchMedia === "function" && matchMedia(DARK_QUERY).matches ? "dark" : "light";
}
/**
* Calls `onScheme` with the resolved scheme now and whenever it changes:
* for "system", when this page's prefers-color-scheme does. Returns a stop
* function.
*/
function watchColorScheme(preference, onScheme) {
	onScheme(resolveColorScheme(preference));
	if (isColorScheme(preference) || typeof matchMedia !== "function") return () => {};
	const query = matchMedia(DARK_QUERY);
	const onChange = () => onScheme(query.matches ? "dark" : "light");
	query.addEventListener("change", onChange);
	return () => query.removeEventListener("change", onChange);
}
// src/lib/frame-pinch.ts
/**
* Hands ctrl+wheel on `iframe` to the app at `origin`, at the same point in
* the frame's own pixels. `skip` leaves the pinch to the page (the canvas
* layout zooms the canvas). Returns the cleanup.
*/
function forwardFramePinch(iframe, origin, skip) {
	const onWheel = (e) => {
		if (!e.ctrlKey || skip?.()) return;
		e.preventDefault();
		const r = iframe.getBoundingClientRect();
		const k = iframe.offsetWidth ? r.width / iframe.offsetWidth : 1;
		iframe.contentWindow?.postMessage({
			type: "appos:pinch-in",
			x: (e.clientX - r.left) / k,
			y: (e.clientY - r.top) / k,
			deltaY: e.deltaY,
			deltaMode: e.deltaMode
		}, origin);
	};
	iframe.addEventListener("wheel", onWheel, { passive: false });
	return () => iframe.removeEventListener("wheel", onWheel);
}
// src/lib/external-link.ts
/** The URL to open: https, or http on a loopback host. Anything else (javascript:, data:, blob:, file:) is refused. */
function externalUrl(value) {
	if (typeof value !== "string" || value.length > 8192) return void 0;
	let url;
	try {
		url = new URL(value);
	} catch {
		return;
	}
	if (url.protocol === "https:") return url.href;
	if (url.protocol === "http:" && [
		"localhost",
		"127.0.0.1",
		"[::1]"
	].includes(url.hostname)) return url.href;
}
/** Opens `url` as a fresh top-level page: no opener, no referrer. Returns false when the URL was refused. */
function openExternal(value, open = window.open.bind(window)) {
	const url = externalUrl(value);
	if (!url) return false;
	open(url, "_blank", "noopener,noreferrer");
	return true;
}
// src/lib/ai-spend.ts
var price = (input, output) => ({
	input,
	output,
	cacheRead: input / 10,
	cacheWrite: input * 1.25
});
/**
* Anthropic's list prices (platform.claude.com pricing, November 2026). A
* model id matches the longest key it starts with, so dated or suffixed ids
* price as their family. Haiku 5.5 prompts over 100K tokens cost 5x; calls
* here are capped well below that in practice, so it is not modeled.
*/
var AI_PRICES = {
	"claude-fable-5-2": price(8, 40),
	"claude-fable-5-1": price(10, 50),
	"claude-fable-5": price(10, 50),
	"claude-mythos-5-2": price(8, 40),
	"claude-mythos-5-1": price(10, 50),
	"claude-opus-5-5": price(4, 20),
	"claude-opus-5": price(5, 25),
	"claude-opus-4": price(5, 25),
	"claude-sonnet-5-5": price(2, 10),
	"claude-sonnet-5": price(2, 10),
	"claude-sonnet-4-6": price(3, 15),
	"claude-sonnet-4": price(3, 15),
	"claude-haiku-5-5": price(.1, .5),
	"claude-haiku-4": price(1, 5)
};
/** A model the table doesn't know costs as much as the dearest one, so a limit never under-counts. */
var UNKNOWN_MODEL_PRICE = price(10, 50);
function priceOf(model) {
	let best;
	for (const k of Object.keys(AI_PRICES)) if (model.startsWith(k) && (!best || k.length > best.length)) best = k;
	return best ? AI_PRICES[best] : UNKNOWN_MODEL_PRICE;
}
var n = (v) => typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;
/** A call's cost in micro-dollars (millionths of a dollar), rounded up. */
function costMicros(model, usage) {
	if (!usage) return 0;
	const p = priceOf(model);
	const input = usage.inputTokens;
	const output = usage.outputTokens;
	let fresh, read, write;
	if (typeof input === "object" && input) {
		read = n(input.cacheRead);
		write = n(input.cacheWrite);
		fresh = input.noCache !== void 0 ? n(input.noCache) : Math.max(0, n(input.total) - read - write);
	} else {
		fresh = n(input);
		read = write = 0;
	}
	const out = typeof output === "object" && output ? n(output.total) : n(output);
	return Math.ceil(fresh * p.input + read * p.cacheRead + write * p.cacheWrite + out * p.output);
}
/** A limit as sent or stored, or undefined if it isn't one. */
function parseLimit(v) {
	if (v === null) return null;
	if (typeof v !== "number" || !Number.isFinite(v)) return void 0;
	const cents = Math.round(v * 100) / 100;
	return cents > 0 && cents <= 1e4 ? cents : void 0;
}
var limitMicros = (limit) => limit === null ? Infinity : Math.round(limit * 1e6);
/** "$5", "$2.50", "$0.004". */
function formatUsd(dollars) {
	if (dollars === 0) return "$0";
	if (dollars < .01) return `$${dollars.toFixed(3)}`;
	return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
}
function formatLimit(limit) {
	return limit === null ? "No limit" : `${formatUsd(limit)}/day`;
}
/** Limits are per UTC day, on every path. */
var utcDay = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
// packages/appos-host/src/ai.ts
/**
* An AiService that streams through the host's own backend: POST { model?,
* options } to `url`, read NDJSON lines ({ part } … then { done } or
* { error }) back. A non-2xx answer fails the call with its { error } body,
* so a 429 from the gateway reaches the app as code "rate-limited".
*/
function aiGateway({ url, headers, credentials = "same-origin" }) {
	return async function* ({ options, model, signal }) {
		const res = await fetch(url, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				...headers
			},
			body: JSON.stringify({
				model,
				options
			}),
			credentials,
			signal
		});
		if (!res.ok || !res.body) throw await httpError(res);
		const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
		let buffer = "";
		for (;;) {
			const { done, value } = await reader.read();
			buffer += value ?? "";
			const lines = buffer.split("\n");
			buffer = done ? "" : lines.pop();
			for (const line of lines) {
				if (!line.trim()) continue;
				const msg = JSON.parse(line);
				if (msg.error) throw new AiError(msg.error.code, msg.error.message);
				if (msg.done) return;
				if (msg.part) yield revive(msg.part);
			}
			if (done) throw new AiError("provider", "The AI gateway closed the stream early.");
		}
	};
}
async function httpError(res) {
	const body = await res.json().catch(() => void 0);
	const code = body?.error?.code ?? (res.status === 429 ? "rate-limited" : "provider");
	const message = body?.error?.message ?? `The AI gateway answered ${res.status}.`;
	return new AiError(code, message);
}
/** JSON turned the response timestamp into a string; the AI SDK wants a Date. */
function revive(part) {
	if (part.type === "response-metadata" && typeof part.timestamp === "string") return {
		...part,
		timestamp: new Date(part.timestamp)
	};
	return part;
}
async function* parts(source) {
	if (Symbol.asyncIterator in source) {
		yield* source;
		return;
	}
	const reader = source.getReader();
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) return;
			yield value;
		}
	} finally {
		reader.releaseLock();
	}
}
var SPEND_KEY = "appos-host:ai-spend";
/** localStorage, or memory for this page load when the browser refuses it. */
function browserSpendStore() {
	let memory = null;
	return {
		get() {
			try {
				return localStorage.getItem(SPEND_KEY);
			} catch {
				return memory;
			}
		},
		set(value) {
			memory = value;
			try {
				localStorage.setItem(SPEND_KEY, value);
			} catch {}
		}
	};
}
/** What an embedded app sees over its limit. */
var embedOverLimitMessage = (limit) => `This app reached its AI spend limit for today on this site (${formatLimit(limit)}).`;
function aiBudget(app, limit, store) {
	const read = () => {
		try {
			const s = JSON.parse(store.get() ?? "null");
			if (s && s.day === utcDay() && s.apps && typeof s.apps === "object") return s;
		} catch {}
		return {
			day: utcDay(),
			apps: {}
		};
	};
	return {
		check() {
			const l = limit();
			if ((read().apps[app] ?? 0) >= limitMicros(l)) throw new AiError("over-limit", embedOverLimitMessage(l));
		},
		meter(part, model) {
			if (part.type !== "finish") return;
			const micros = costMicros(model ?? "", part.usage);
			if (!(micros > 0)) return;
			const s = read();
			s.apps[app] = (s.apps[app] ?? 0) + micros;
			store.set(JSON.stringify(s));
		}
	};
}
/**
* Serves one call on the app's port, as appOS's shell does
* (src/lib/capabilities/ai.ts): { op: "stream", options, model? } in;
* { part } messages, then { done } or { error }, out. { op: "abort" } stops
* it. `allowed` runs the permission check (and prompt) first, then `budget`
* the app's spend limit. Returns a cleanup that aborts the call.
*/
function serveAiPort(port, service, allowed, budget) {
	const abort = new AbortController();
	const send = (m) => {
		try {
			port.postMessage(m);
		} catch {
			port.postMessage(JSON.parse(JSON.stringify(m)));
		}
	};
	port.onmessage = async (e) => {
		const msg = e.data;
		if (msg?.op === "abort") return abort.abort();
		if (msg?.op !== "stream") return;
		try {
			if (!service) throw new AiError("unavailable", "This site doesn't offer AI to its apps.");
			if (!await allowed()) throw new AiError("denied", "AI is turned off for this app on this site.");
			budget?.check();
			const options = sanitizeAiOptions(msg.options);
			const model = typeof msg.model === "string" ? msg.model : void 0;
			let served = model;
			for await (const part of parts(service({
				options,
				model,
				signal: abort.signal
			}))) {
				if (part.type === "response-metadata" && typeof part.modelId === "string") served = part.modelId;
				budget?.meter(part, served);
				if (abort.signal.aborted) break;
				const p = plainPart(part);
				if (p) send({ part: p });
			}
			send({ done: true });
		} catch (err) {
			if (!abort.signal.aborted) send({ error: plainAiError(err) });
		} finally {
			port.close();
		}
	};
	port.start();
	return () => {
		abort.abort();
		port.close();
	};
}
// packages/appos-host/src/embed.ts
/** The hosted sandbox: one origin per app identity. */
var DEFAULT_SANDBOX = "https://{key}.apps.auiusercontent.com";
var EmbedError = class extends Error {
	code;
	constructor(code, message) {
		super(message);
		this.name = "EmbedError";
		this.code = code;
	}
};
/** The iframe's sandbox flags: the same as appOS's app frames. */
var SANDBOX_FLAGS = "allow-scripts allow-same-origin allow-forms allow-popups allow-downloads";
/** The app's origin for a sandbox template. */
function sandboxOrigin(template, key) {
	if (!template.includes("{key}")) throw new EmbedError("bad-sandbox", `The sandbox "${template}" has no {key}.`);
	return new URL(template.replace("{key}", key)).origin;
}
async function sha256Hex(bytes) {
	const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
	return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}
/**
* Fetches a bundle and checks it as far as the host can. Signed: a valid
* integrity block, every signature valid, a DID the sandbox runs; the
* sandbox checks it again, fully (keys for did:web/did:plc, the label,
* downgrades), before it runs. Unsigned: a .wbn from this page's own
* origin, whose URL becomes its identity; the sandbox checks that too.
*/
async function loadBundle(src, signal) {
	let bytes;
	let url;
	if (typeof src === "string" || src instanceof URL) {
		url = new URL(src, location.href).href;
		const res = await fetch(url, {
			signal,
			credentials: "omit"
		});
		if (!res.ok) throw new EmbedError("fetch-failed", `Could not load ${url}: ${res.status} ${res.statusText}`);
		bytes = await res.arrayBuffer();
	} else bytes = src instanceof Uint8Array ? new Uint8Array(src).buffer : src.slice(0);
	const view = new Uint8Array(bytes);
	const hash = await sha256Hex(bytes);
	if (!isSigned(view)) {
		if (!isWebBundle(view)) throw new EmbedError("not-a-bundle", "Not an app bundle (.wbn or .swbn).");
		const id = url ? bundleUrlId(url) : void 0;
		if (!url || !id) throw new EmbedError("unsigned", "An unsigned bundle (.wbn) needs an https URL (or http on localhost).");
		if (new URL(id).origin !== location.origin) throw new EmbedError("unsigned", `An unsigned bundle must come from this site (${location.origin}). Sign it (appos sign) to embed it from ${new URL(id).origin}.`);
		return {
			bytes,
			hash,
			id,
			signed: false,
			key: await labelForUrl(id),
			...nameOf(view)
		};
	}
	let signed;
	try {
		signed = parseSignedBundle(view);
		await verifySignatures(signed);
	} catch (e) {
		throw new EmbedError("bad-signature", `The bundle's signature does not check out: ${e.message}`);
	}
	if (!parseDid(signed.webBundleId)) throw new EmbedError("bad-identity", `"${signed.webBundleId}" is not a DID appOS runs (did:key, did:web, did:plc).`);
	return {
		bytes,
		hash,
		id: signed.webBundleId,
		signed: true,
		key: await labelForId(signed.webBundleId),
		...nameOf(signed.bundle)
	};
}
function nameOf(wbn) {
	try {
		const meta = readBundleMeta(wbn);
		return {
			name: meta.name ?? "This app",
			icon: meta.icon,
			permissions: readManifest(wbn).permissions
		};
	} catch {
		return { name: "This app" };
	}
}
/** How long the boot page has to say it is ready. */
var READY_TIMEOUT_MS = 15e3;
/** Requests from appos-client this host doesn't serve: answered so the app doesn't wait. */
var UNSERVED_REQUESTS = /* @__PURE__ */ new Set([
	"appos:hello",
	"appos:new-grain",
	"appos:open-grain",
	"appos:open-web",
	"appos:files-open",
	"appos:files-list",
	"appos:files-recent",
	"appos:files-open-address",
	"appos:set-title",
	"appos:share-link",
	"appos:share-file",
	"appos:sign-in",
	"appos:update-from-cloud",
	"appos:check-update",
	"appos:backend",
	"appos:live-file"
]);
/**
* Runs the app at `src` in `iframe`. Returns at once; progress and errors
* come through the callbacks.
*/
function embedApp(iframe, options) {
	let live = options;
	const abort = new AbortController();
	const cleanups = [];
	/** Answers given to prompts in this embed; a reload asks again. */
	const answered = /* @__PURE__ */ new Map();
	const asking = /* @__PURE__ */ new Map();
	let destroyed = false;
	/** Posts to the frame once its origin is known. */
	let post;
	let scheme = "light";
	let preference = options.colorScheme ?? "system";
	const setScheme = (next) => {
		scheme = next;
		iframe.style.colorScheme = next;
		post?.(colorSchemeMessage(next));
	};
	let unwatch = watchColorScheme(preference, setScheme);
	const fail = (error) => {
		if (destroyed) return;
		const e = error instanceof EmbedError ? error : new EmbedError("error", error instanceof Error ? error.message : String(error));
		live.onError?.(e);
	};
	const state = (cap) => {
		const answer = answered.get(cap);
		if (answer !== void 0) return answer ? "granted" : "denied";
		return live.permissions?.[cap] ?? "prompt";
	};
	const allowed = (app, cap) => {
		const now = state(cap);
		if (now !== "prompt") return Promise.resolve(now === "granted");
		let p = asking.get(cap);
		if (!p) {
			const ask = live.onPermissionRequest;
			p = Promise.resolve(ask ? ask({
				capability: cap,
				app
			}) : false).then((yes) => {
				answered.set(cap, yes === true);
				return yes === true;
			}).finally(() => asking.delete(cap));
			asking.set(cap, p);
		}
		return p;
	};
	(async () => {
		const bundle = await loadBundle(options.src, abort.signal);
		if (destroyed) return;
		const origin = sandboxOrigin(options.sandbox ?? "https://{key}.apps.auiusercontent.com", bundle.key);
		const app = {
			id: bundle.id,
			signed: bundle.signed,
			name: bundle.name,
			icon: bundle.icon,
			origin
		};
		const limit = () => parseLimit(live.spendLimit) ?? 5;
		const budget = aiBudget(app.id, limit, options.spendStore ?? browserSpendStore());
		live.onVerified?.(app);
		let expectAppLoad = false;
		const silent = setTimeout(() => fail(new EmbedError("no-sandbox", `The sandbox at ${origin} did not answer. Check that it is reachable and lets ${location.origin} frame it.`)), READY_TIMEOUT_MS);
		const send = (msg, transfer = []) => iframe.contentWindow?.postMessage(msg, origin, transfer);
		post = send;
		const sendBundle = () => {
			const copy = bundle.bytes.slice(0);
			if (bundle.signed) send({
				type: "appos:load",
				bundle: copy,
				hash: bundle.hash,
				ack: true
			}, [copy]);
			else send({
				type: "appos:load-url",
				bundle: copy,
				url: bundle.id,
				hash: bundle.hash,
				ack: true
			}, [copy]);
		};
		const onMessage = (event) => {
			if (event.origin !== origin || event.source !== iframe.contentWindow) return;
			const data = event.data;
			const type = typeof data?.type === "string" ? data.type : "";
			const id = typeof data?.id === "string" ? data.id : "";
			switch (type) {
				case "appos:ready":
					clearTimeout(silent);
					send(colorSchemeMessage(scheme));
					send({
						type: "appos:open",
						hash: bundle.hash,
						ack: true
					});
					return;
				case "appos:need-bundle":
					sendBundle();
					return;
				case "appos:loaded":
					expectAppLoad = true;
					send({ type: "appos:loaded:reply" });
					return;
				case "appos:location":
					send(colorSchemeMessage(scheme));
					return;
				case "appos:error": {
					const d = event.data;
					fail(new EmbedError(typeof d.code === "string" ? d.code : "sandbox", String(d.message ?? "The sandbox refused the app.")));
					return;
				}
				case "appos:log": {
					const d = event.data;
					live.onLog?.({
						level: String(d.level ?? "log"),
						text: String(d.text ?? ""),
						time: Number(d.time) || Date.now()
					});
					return;
				}
				case "appos:ai": {
					const port = event.ports[0];
					if (port) cleanups.push(serveAiPort(port, live.services?.ai, () => allowed(app, "ai"), budget));
					return;
				}
				case "appos:permission": {
					const reply = (body) => send({
						type: "appos:permission:reply",
						id,
						...body
					});
					if (data?.cap !== "ai") {
						reply({ state: "denied" });
						return;
					}
					if (!live.services?.ai) reply({ state: "denied" });
					else if (data.request) allowed(app, "ai").then((yes) => reply({ state: yes ? "granted" : "denied" }));
					else reply({ state: state("ai") });
					return;
				}
				case "appos:open-settings":
					send({
						type: "appos:open-settings:reply",
						id
					});
					return;
				case "appos:open-external":
					if (openExternal(data?.url)) send({
						type: "appos:open-external:reply",
						id
					});
					else send({
						type: "appos:open-external:reply",
						id,
						error: "bad-request",
						message: "Only https links can be opened."
					});
					return;
				case "appos:voice": {
					const port = event.ports[0];
					port?.postMessage({
						event: "error",
						code: "unavailable",
						message: "This site doesn't offer voice to embedded apps."
					});
					port?.postMessage({ event: "end" });
					port?.close();
					return;
				}
			}
			const port = event.ports[0];
			const message = "This site doesn't offer that to embedded apps.";
			if (port) {
				port.postMessage({ error: {
					code: "unavailable",
					message
				} });
				port.close();
			}
			if (UNSERVED_REQUESTS.has(type)) send({
				type: `${type}:reply`,
				id,
				error: "unavailable",
				message
			});
		};
		const onLoad = () => {
			if (!expectAppLoad) return;
			expectAppLoad = false;
			live.onLoad?.(app);
		};
		window.addEventListener("message", onMessage);
		iframe.addEventListener("load", onLoad);
		const offPinch = forwardFramePinch(iframe, origin);
		cleanups.push(() => {
			clearTimeout(silent);
			window.removeEventListener("message", onMessage);
			iframe.removeEventListener("load", onLoad);
			offPinch();
		});
		iframe.setAttribute("sandbox", SANDBOX_FLAGS);
		const extra = frameAllow(bundle.permissions);
		if (extra.length) iframe.allow = [.../* @__PURE__ */ new Set([...iframe.allow.split(";").map((f) => f.trim()).filter(Boolean), ...extra])].join("; ");
		iframe.src = `${origin}/__appos/boot.html`;
	})().catch((e) => {
		if (!abort.signal.aborted) fail(e);
	});
	return {
		update(next) {
			live = next;
			const nextPreference = next.colorScheme ?? "system";
			if (nextPreference !== preference) {
				preference = nextPreference;
				unwatch();
				unwatch = watchColorScheme(preference, setScheme);
			}
		},
		destroy() {
			destroyed = true;
			unwatch();
			post = void 0;
			abort.abort();
			for (const c of cleanups.splice(0)) c();
			iframe.removeAttribute("src");
		}
	};
}
// packages/appos-host/src/AppOSApp.tsx
var LABELS = { ai: "use AI" };
/**
* An appOS app in a sandboxed frame, with this page as its shell. `services`
* answer its capability calls; `permissions` are the defaults ("prompt" when
* missing). Without onPermissionRequest, a "prompt" shows a small built-in
* question over the frame. `colorScheme` ("light", "dark", default
* "system") is the app's light or dark; pass the site's theme to have the
* app follow it. Changing services, permissions, colorScheme or callbacks
* doesn't reload the app; changing `src` or `sandbox` does.
*/
function AppOSApp({ src, sandbox, className, style, title, ...live }) {
	const frame = useRef(null);
	const embed = useRef(null);
	const [app, setApp] = useState();
	const [loaded, setLoaded] = useState(false);
	const [error, setError] = useState();
	const [prompt, setPrompt] = useState();
	const liveOptions = {
		...live,
		onVerified: (a) => {
			setApp(a);
			live.onVerified?.(a);
		},
		onLoad: (a) => {
			setLoaded(true);
			live.onLoad?.(a);
		},
		onError: (e) => {
			setError(e);
			live.onError?.(e);
		},
		onPermissionRequest: live.onPermissionRequest ?? ((request) => new Promise((answer) => setPrompt({
			request,
			answer
		})))
	};
	const latest = useRef(liveOptions);
	latest.current = liveOptions;
	useEffect(() => {
		embed.current?.update(latest.current);
	});
	useEffect(() => {
		const iframe = frame.current;
		if (!iframe) return;
		setApp(void 0);
		setLoaded(false);
		setError(void 0);
		const e = embedApp(iframe, {
			...latest.current,
			src,
			sandbox
		});
		embed.current = e;
		return () => {
			e.destroy();
			embed.current = null;
			setPrompt((p) => {
				p?.answer(false);
			});
		};
	}, [src, sandbox]);
	const answer = (yes) => {
		prompt?.answer(yes);
		setPrompt(void 0);
	};
	return /* @__PURE__ */ jsxs("div", {
		className,
		style: {
			position: "relative",
			colorScheme: live.colorScheme && live.colorScheme !== "system" ? live.colorScheme : void 0,
			...style
		},
		"data-appos-app": app?.id,
		children: [
			/* @__PURE__ */ jsx("iframe", {
				ref: frame,
				title: title ?? app?.name ?? "appOS app",
				allow: BASE_FRAME_ALLOW.join("; "),
				style: {
					border: 0,
					width: "100%",
					height: "100%",
					display: "block",
					visibility: loaded ? "visible" : "hidden"
				}
			}),
			!loaded && !error && /* @__PURE__ */ jsxs("div", {
				role: "status",
				style: overlay,
				children: [
					"Loading ",
					app?.name ?? "app",
					"…"
				]
			}),
			error && /* @__PURE__ */ jsx("div", {
				role: "alert",
				style: overlay,
				children: /* @__PURE__ */ jsx("p", {
					style: {
						maxWidth: 420,
						margin: 0
					},
					children: error.message
				})
			}),
			prompt && /* @__PURE__ */ jsx("div", {
				role: "dialog",
				"aria-label": "Permission",
				style: {
					...overlay,
					background: "rgba(0,0,0,0.35)"
				},
				children: /* @__PURE__ */ jsxs("div", {
					style: card,
					children: [/* @__PURE__ */ jsxs("p", {
						style: { margin: "0 0 12px" },
						children: [
							/* @__PURE__ */ jsx("strong", { children: prompt.request.app.name }),
							" wants to ",
							LABELS[prompt.request.capability],
							"."
						]
					}), /* @__PURE__ */ jsxs("div", {
						style: {
							display: "flex",
							gap: 8,
							justifyContent: "flex-end"
						},
						children: [/* @__PURE__ */ jsx("button", {
							type: "button",
							onClick: () => answer(false),
							children: "Don't allow"
						}), /* @__PURE__ */ jsx("button", {
							type: "button",
							onClick: () => answer(true),
							children: "Allow"
						})]
					})]
				})
			})
		]
	});
}
var overlay = {
	position: "absolute",
	inset: 0,
	display: "flex",
	alignItems: "center",
	justifyContent: "center",
	padding: 16,
	textAlign: "center",
	font: "14px/1.4 system-ui, sans-serif"
};
var card = {
	background: "Canvas",
	color: "CanvasText",
	borderRadius: 10,
	padding: 16,
	maxWidth: 360,
	boxShadow: "0 8px 30px rgba(0,0,0,0.25)",
	textAlign: "left"
};
export { AiError, AppOSApp, DEFAULT_SANDBOX, EmbedError, aiGateway, embedApp, loadBundle };
