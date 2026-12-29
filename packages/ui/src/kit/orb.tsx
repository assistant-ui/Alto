// A moving orb of color, its own for every seed: an assistant's face, or somebody's without a picture. An entry of its own,
// as it brings Paper's shaders. It rests while it is off the page, and stays still for who asked for less motion.
import { Warp } from "@paper-design/shaders-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useCalm, useWebGL } from "./shader";

type Shape = "checks" | "stripes" | "edge";
type Aspect = `${number}:${number}`;
type Values = {
  proportion: number;
  softness: number;
  distortion: number;
  swirl: number;
  swirlIterations: number;
  shapeScale: number;
  speed: number;
  scale: number;
  rotation: number;
  offsetX: number;
  offsetY: number;
};
type Config = { colors: { color1: string; color2: string; color3: string }; shape: Shape; values: Values; grain: number };

const ASPECTS: Aspect[] = ["1:1", "4:5", "5:4", "3:4", "4:3", "2:3", "3:2", "9:16", "16:9", "21:9", "1200:630", "3:1"];
const SHAPES: Shape[] = ["checks", "stripes", "edge"];
/** Each value's least, most, step and decimals, then the least and most a seed gives it. */
const VALUE_DEFS = [
  ["proportion", 0, 1, 0.01, 2, 0.2, 0.8],
  ["softness", 0, 1, 0.01, 2, 0.3, 1],
  ["distortion", 0, 1, 0.01, 2, 0.05, 0.6],
  ["swirl", 0, 1, 0.01, 2, 0.2, 1],
  ["swirlIterations", 0, 20, 1, 0, 0, 6],
  ["shapeScale", 0, 1, 0.01, 2, 0, 0.6],
  ["speed", 0, 30, 0.1, 1, 4, 18],
  ["scale", 0.01, 4, 0.01, 2, 0.15, 1.2],
  ["rotation", 0, 360, 1, 0, 0, 360],
  ["offsetX", -1, 1, 0.01, 2, -0.8, 0.8],
  ["offsetY", -1, 1, 0.01, 2, -0.8, 0.8],
] as const;
const DEFAULT_VALUES: Values = { proportion: 0.35, softness: 1, distortion: 0.32, swirl: 1, swirlIterations: 0, shapeScale: 0, speed: 12.2, scale: 0.31, rotation: 176, offsetX: 0.65, offsetY: 0.09 };
const PRESETS = new Map<string, Config["colors"]>([
  ["aiellie", { color1: "#a5b4fc", color2: "#e0e7ff", color3: "#4f46e5" }],
  ["openai", { color1: "#10a37f", color2: "#d1f5e9", color3: "#0b7a5f" }],
  ["google", { color1: "#4285f4", color2: "#fce8e6", color3: "#ea4335" }],
  ["anthropic", { color1: "#d97757", color2: "#f5efe6", color3: "#8c4a2f" }],
  ["x", { color1: "#71767b", color2: "#e7e9ea", color3: "#0f1419" }],
  ["deepseek", { color1: "#4d6bfe", color2: "#e3e9ff", color3: "#1c2f9e" }],
]);
const GRAIN_TEXTURE =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='140' height='140'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E";
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

function hashSeed(text: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function rngFor(seed: number) {
  let state = seed || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function hslToHex(hue: number, saturation: number, lightness: number) {
  const a = (saturation / 100) * Math.min(lightness / 100, 1 - lightness / 100);
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12;
    const value = lightness / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(255 * value)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

function generatedConfig(seed: string): Config {
  const name = seed.trim().toLowerCase();
  const preset = PRESETS.get(name);
  if (preset) return { colors: preset, shape: "edge", values: DEFAULT_VALUES, grain: 0 };
  const rng = rngFor(hashSeed(name));
  const values = {} as Values;
  for (const [key, min, max, step, decimals, seedMin, seedMax] of VALUE_DEFS) {
    const raw = seedMin + rng() * (seedMax - seedMin);
    const stepped = Math.round((raw - min) / step) * step + min;
    values[key] = Number(clamp(stepped, min, max).toFixed(decimals));
  }
  const shape = SHAPES[Math.floor(rng() * SHAPES.length)]!;
  const hue = Math.floor(rng() * 360);
  const spread = 20 + Math.floor(rng() * 60);
  return {
    values,
    shape,
    colors: {
      color1: hslToHex(hue, 90, 76),
      color2: hslToHex((hue + spread) % 360, 100, 93),
      color3: hslToHex((hue + 360 - spread) % 360, 72, 45),
    },
    grain: Math.round(rng() * 50) / 100,
  };
}

function colorFromBytes(bytes: Uint8Array, offset: number) {
  const hex = Array.from(bytes.subarray(offset, offset + 4), (value) => value.toString(16).padStart(2, "0")).join("");
  return `#${hex.endsWith("ff") ? hex.slice(0, -2) : hex}`;
}

/** A seed the orb's editor wrote ("s1_…", "s2_…") holds all there is to it. */
function decodeSeed(seed: string) {
  const isV1 = seed.startsWith("s1_");
  const isV2 = seed.startsWith("s2_");
  if (!isV1 && !isV2) return null;
  try {
    const encoded = seed.slice(3).replaceAll("-", "+").replaceAll("_", "/");
    const binary = atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "="));
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    if (bytes.length !== (isV1 ? 43 : 47) || bytes[0] !== (isV1 ? 1 : 2)) return null;
    const view = new DataView(bytes.buffer);
    const customWidth = isV2 ? view.getUint16(43) : 0;
    const customHeight = isV2 ? view.getUint16(45) : 0;
    const customRatio = customWidth / customHeight;
    const customAspect = isV2 && bytes[2] === 255 && customWidth > 0 && customHeight > 0 && customWidth <= 8192 && customHeight <= 8192 && customRatio >= 0.1 && customRatio <= 10 ? (`${customWidth}:${customHeight}` as Aspect) : null;
    const aspect = ASPECTS[bytes[2]!] ?? customAspect;
    const shape = SHAPES[bytes[3]!];
    if (!aspect || !shape || bytes[4]! > 100) return null;
    let offset = 5;
    const colors = { color1: colorFromBytes(bytes, offset), color2: colorFromBytes(bytes, offset + 4), color3: colorFromBytes(bytes, offset + 8) };
    offset += 12;
    const values = {} as Values;
    for (const [key, min, max, step, decimals] of VALUE_DEFS) {
      const value = min + view.getUint16(offset) * step;
      if (value > max) return null;
      values[key] = Number(value.toFixed(decimals));
      offset += 2;
    }
    const radius = view.getUint16(offset);
    const time = view.getUint16(offset + 2) / 10;
    if (radius > 140 || time > 60 || bytes[1]! > 1) return null;
    return { config: { colors, shape, values, grain: bytes[4]! / 100 }, aspect, radius, time, image: bytes[1] === 1 };
  } catch {
    return null;
  }
}

const KEEPS = { preserveDrawingBuffer: true };

export type OrbProps = {
  /** A name, an id, or what the orb's editor wrote. The same one is the same orb everywhere. */
  seed: string;
  /** Its shorter edge, in CSS pixels. */
  size?: number;
  /** An exact size instead, such as a background's. */
  width?: number;
  height?: number;
  /** Half of `size` makes it round. */
  radius?: number;
  /** Only its colors, at rest: for one among many, as a browser draws only a few moving ones. */
  still?: boolean;
  /** How fast it moves, beside its own speed: 0.1 is barely. */
  speed?: number;
  /** Its canvas is copied from (drawImage), so it keeps what it drew. */
  copied?: boolean;
  className?: string;
  style?: CSSProperties;
};

export function Orb({ seed, size = 280, width: widthProp, height: heightProp, radius: radiusProp, still, speed = 1, copied, className, style }: OrbProps) {
  const decoded = useMemo(() => decodeSeed(seed), [seed]);
  const config = useMemo(() => decoded?.config ?? generatedConfig(seed), [decoded, seed]);
  const calm = useCalm();
  const draws = useWebGL(!still);
  // A page with too many shaders has its oldest taken away: the colors under this one take over, not a blank.
  const [lost, setLost] = useState(false);
  const node = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const orb = node.current!;
    const lose = () => setLost(true);
    orb.addEventListener("webglcontextlost", lose, true);
    return () => orb.removeEventListener("webglcontextlost", lose, true);
  }, []);
  const [aspectWidth, aspectHeight] = (decoded?.aspect ?? "1:1").split(":").map(Number) as [number, number];
  const ratio = aspectWidth / aspectHeight;
  const width = widthProp ?? (ratio >= 1 ? Math.round(size * ratio) : size);
  const height = heightProp ?? (ratio >= 1 ? size : Math.round(size / ratio));
  const radius = radiusProp ?? decoded?.radius ?? 24;
  const { color1, color2, color3 } = config.colors;
  return (
    // Its colors are under it too, for a browser without WebGL.
    <div ref={node} className={className} aria-hidden style={{ position: "relative", flex: "none", width, height, overflow: "hidden", borderRadius: radius, background: `linear-gradient(135deg, ${color1}, ${color2}, ${color3})`, ...style }}>
      {draws && !lost && <Warp width={width} height={height} frame={decoded?.image ? decoded.time * 1000 : undefined} colors={[color1, color2, color3]} shape={config.shape} {...config.values} speed={calm ? 0 : config.values.speed * speed} webGlContextAttributes={copied ? KEEPS : undefined} />}
      {config.grain > 0 && <div style={{ position: "absolute", inset: 0, pointerEvents: "none", backgroundImage: `url("${GRAIN_TEXTURE}")`, backgroundSize: "140px 140px", mixBlendMode: "overlay", opacity: config.grain }} />}
    </div>
  );
}
