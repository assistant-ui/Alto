import { isRecord } from "./usage.ts";

/** Text as tokens, a token per 3 characters: more than most text has, so an estimate rarely under-counts. */
export const tokensIn = (chars: number) => Math.ceil(chars / 3);
/**
 * Anthropic's image limits by resolution tier (platform.claude.com/docs/en/build-with-claude/vision, "Resolution and
 * token cost", read December 13, 2026): the long edge and the visual tokens an image is downscaled to fit. Claude 4.7
 * and later are high-resolution; every other model is standard.
 */
const IMAGE_TIERS = { high: { maxEdge: 2576, maxTokens: 4784 }, standard: { maxEdge: 1568, maxTokens: 1568 } };

/**
 * A model's image tier. An id that isn't a known Claude (or none, as a hold priced at the dearest) is high-resolution,
 * the tier that counts an image as more tokens or the same.
 */
function imageTier(model: string) {
  const m = /^claude-(?:(opus|sonnet|haiku)-(\d+)(?:-(\d)(?!\d))?|\d)/.exec(model);
  if (!m) return IMAGE_TIERS.high; // claude-fable-…, claude-mythos-…, and ids that aren't Claude's
  if (!m[1]) return IMAGE_TIERS.standard; // claude-3-5-sonnet and the like
  const major = Number(m[2]);
  return major > 4 || (major === 4 && Number(m[3] ?? 0) >= 7) ? IMAGE_TIERS.high : IMAGE_TIERS.standard;
}

/** Visual tokens: one per 28x28-pixel patch. */
const patches = (width: number, height: number) => Math.ceil(width / 28) * Math.ceil(height / 28);

/** Round half to even, as the API resolves .5 ties (the vision-coordinates page's reference implementation). */
function roundTiesToEven(v: number): number {
  const floor = Math.floor(v);
  return v - floor !== 0.5 ? Math.round(v) : floor % 2 === 0 ? floor : floor + 1;
}

/**
 * The size Claude downscales an image to, as the vision-coordinates page's reference resizedSize: the largest
 * aspect-preserving size whose padded edges fit maxEdge and whose patches fit maxTokens.
 */
function resizedSize(width: number, height: number, maxEdge: number, maxTokens: number): [number, number] {
  const fits = (w: number, h: number) => Math.ceil(w / 28) * 28 <= maxEdge && Math.ceil(h / 28) * 28 <= maxEdge && patches(w, h) <= maxTokens;
  if (fits(width, height)) return [width, height];
  if (height > width) {
    const [h, w] = resizedSize(height, width, maxEdge, maxTokens);
    return [w, h];
  }
  const aspect = width / height;
  let lo = 1;
  let hi = width;
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (fits(mid, Math.max(roundTiesToEven(mid / aspect), 1))) lo = mid;
    else hi = mid;
  }
  return [lo, Math.max(roundTiesToEven(lo / aspect), 1)];
}

/** An image's visual tokens on a model: its patches once downscaled to the model's tier. */
function imageTokensOn(model: string, size: { width: number; height: number }): number {
  const tier = imageTier(model);
  const [w, h] = resizedSize(size.width, size.height, tier.maxEdge, tier.maxTokens);
  return patches(w, h);
}

/** An inline file's bytes: a Uint8Array, or base64 (as sanitizeAiOptions lets through: data.type "data"). */
function bytesOf(data: unknown): Uint8Array | undefined {
  if (data instanceof Uint8Array) return data;
  if (typeof data !== "string") return undefined;
  try {
    const bin = atob(data.replace(/^data:[^,]*,/, ""));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return undefined;
  }
}

/** A PNG, JPEG, GIF or WebP's width and height from its header (the formats Anthropic reads), else nothing. */
function imageSize(b: Uint8Array): { width: number; height: number } | undefined {
  const be16 = (i: number) => (b[i]! << 8) | b[i + 1]!;
  const le16 = (i: number) => b[i]! | (b[i + 1]! << 8);
  const be32 = (i: number) => be16(i) * 65536 + be16(i + 2);
  const le24 = (i: number) => le16(i) | (b[i + 2]! << 16);
  const ascii = (i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));
  const size = (width: number, height: number) => (width > 0 && height > 0 ? { width, height } : undefined);
  if (b.length >= 24 && be32(0) === 0x89504e47 && be32(4) === 0x0d0a1a0a && ascii(12, 4) === "IHDR") return size(be32(16), be32(20));
  if (b.length >= 10 && ascii(0, 4) === "GIF8") return size(le16(6), le16(8));
  if (b.length >= 30 && ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") {
    const chunk = ascii(12, 4);
    if (chunk === "VP8X") return size(le24(24) + 1, le24(27) + 1);
    if (chunk === "VP8 ") return size(le16(26) & 0x3fff, le16(28) & 0x3fff);
    if (chunk === "VP8L" && b[20] === 0x2f) {
      const bits = le16(21) + le16(23) * 65536;
      return size((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
    }
    return undefined;
  }
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return undefined;
  // JPEG: walk the markers to the first start of frame (SOF0 to SOF15 but DHT, JPG and DAC), which holds the size.
  let i = 2;
  while (i + 9 <= b.length) {
    if (b[i] !== 0xff) return undefined;
    const marker = b[i + 1]!;
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return size(be16(i + 7), be16(i + 5));
    if (marker === 0xd9 || marker === 0xda) return undefined;
    i += marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) ? 2 : 2 + be16(i + 2);
  }
  return undefined;
}

/**
 * An image file part's width and height, read from its header. Nothing when it isn't an inline image whose header
 * gives one: then it counts by its length, as text does.
 */
function imageOf(part: Record<string, unknown>): { width: number; height: number } | undefined {
  if (part.type !== "file" || typeof part.mediaType !== "string" || !/^image(\/|$)/.test(part.mediaType)) return undefined;
  if (!isRecord(part.data) || part.data.type !== "data") return undefined;
  const bytes = bytesOf(part.data.data);
  return bytes && imageSize(bytes);
}

/**
 * A prompt and its tools as tokens on a model: text by its characters (tokensIn), and each image where the provider
 * reads one (a file part of a message, or a file item of a tool result's content output) by imageTokensOn, not by
 * its base64, which would count a photo as a long prompt. Anything else that looks like an image (an app's own JSON
 * with type "image", a file whose bytes aren't an image) counts by its length.
 */
export function promptTokens(prompt: unknown, tools: unknown): (model: string) => number {
  const images: { width: number; height: number }[] = [];
  const counted = (part: unknown) => {
    const size = isRecord(part) ? imageOf(part) : undefined;
    if (!size) return part;
    images.push(size);
    return null;
  };
  const messages = Array.isArray(prompt)
    ? prompt.map((m) => {
        if (!isRecord(m) || !Array.isArray(m.content)) return m;
        const content = m.content.map((p) => {
          if (isRecord(p) && p.type === "tool-result" && isRecord(p.output) && p.output.type === "content" && Array.isArray(p.output.value))
            return { ...p, output: { ...p.output, value: p.output.value.map(counted) } };
          return counted(p);
        });
        return { ...m, content };
      })
    : prompt;
  const text = tokensIn(JSON.stringify([messages ?? null, tools ?? null]).length);
  return (model) => images.reduce((sum, size) => sum + imageTokensOn(model, size), text);
}
