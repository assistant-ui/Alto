// A wallpaper: color that flows slowly behind a page, as a phone's moving one. Each has a light look and a dark one,
// picked by hand; any other name makes its own. An entry of its own, as it brings Paper's shaders. It fills what it
// is put in. It holds still with `motion` off, and for who asked for less motion.
import { ShaderFitOptions, getShaderColorFromString, meshGradientFragmentShader, type PaperShaderElement } from "@paper-design/shaders";
import { ShaderMount } from "@paper-design/shaders-react";
import { useImperativeHandle, useMemo, useRef, type CSSProperties, type Ref } from "react";
import { bgColors, bgGradient } from "./bg-colors";
import { useCalm, useWebGL } from "./shader";

export { BACKGROUNDS, bgColors, bgGradient } from "./bg-colors";

/**
 * Paper's mesh gradient, dithered. Close colors (the dark looks, the muted ones) have too few shades between them for
 * a screen, and show as rings. So each pixel is moved by up to one shade, its own amount, before it is drawn: too
 * fine to see, and the rings are gone. Added at the shader's last line; without that line it is Paper's as it comes.
 */
const DRAWN = "fragColor = vec4(color, opacity);";
const DITHER = `
  highp vec2 ditherAt = gl_FragCoord.xy;
  highp float ditherA = fract(52.9829189 * fract(dot(ditherAt, vec2(0.06711056, 0.00583715))));
  highp float ditherB = fract(52.9829189 * fract(dot(ditherAt + 47.0, vec2(0.06711056, 0.00583715))));
  color += (ditherA + ditherB - 1.0) / 255.0;
  `;
const FRAGMENT = meshGradientFragmentShader.replace(DRAWN, DITHER + DRAWN);

/**
 * At most this many pixels, at the screen's own pixel ratio or less: each frame it flows shades every pixel on the GPU,
 * and a soft gradient drawn at a laptop's CSS pixels and stretched looks the same. Paper's 2× floor and 18 million
 * shaded a Retina window's 5 to 18 million every frame, beside the shell's own (AUI-1049).
 */
const MAX_PIXELS = 1920 * 1080;

/** The width of a moment's small picture: it has nothing finer than this. */
const STILL = 96;

/** Where a wallpaper is in its flow. */
export type BgMoment = {
  /** For `from`, to go on there. */
  frame: number;
  /** How it looks then, small, as a data: URL: stretched, it is what to show until the shader draws. */
  still: string;
};
export type BgHandle = {
  /** Where it is now; undefined while no shader draws it. */
  now(): BgMoment | undefined;
};

export type BgProps = {
  /** One of BACKGROUNDS, or any name: the same one is the same wallpaper everywhere. */
  name: string;
  /** Its dark look. */
  dark?: boolean;
  /** Whether it flows. Off, it holds where it is. */
  motion?: boolean;
  /** The `frame` of a moment it had (BgHandle), to go on from there. */
  from?: number;
  ref?: Ref<BgHandle>;
  /** A small picture without a shader. It keeps its colors even in a contrast theme. */
  swatch?: boolean;
  className?: string;
  style?: CSSProperties;
};

export function Bg({ name, dark = false, motion = true, swatch = false, from = 0, ref, className, style }: BgProps) {
  const colors = bgColors(name, dark);
  const calm = useCalm();
  const draws = useWebGL(!swatch);
  const speed = calm || !motion ? 0 : 0.22;
  const drawn = useRef<PaperShaderElement>(null);
  useImperativeHandle(ref, () => ({
    now() {
      const shader = drawn.current?.paperShaderMount;
      const canvas = drawn.current?.querySelector("canvas");
      const small = document.createElement("canvas");
      const to = small.getContext("2d");
      // A browser may take the graphics from a page it put away: all there is to copy then is empty.
      if (!shader || !canvas?.width || !canvas.height || !to || canvas.getContext("webgl2")?.isContextLost()) return undefined;
      small.width = STILL;
      small.height = Math.max(1, Math.round((STILL * canvas.height) / canvas.width));
      // What it drew is gone from its canvas once it is on screen: drawn again, at once, as it only is while it holds still.
      const frame = shader.getCurrentFrame();
      shader.setSpeed(0);
      shader.setFrame(frame);
      to.imageSmoothingQuality = "high";
      to.drawImage(canvas, 0, 0, small.width, small.height);
      shader.setSpeed(speed);
      return { frame, still: small.toDataURL() };
    },
  }), [speed]);
  // As Paper's own MeshGradient sets them: the colors, how far they bend and swirl, and a little larger than the box.
  const uniforms = useMemo(
    () => ({
      u_colors: colors.map(getShaderColorFromString),
      u_colorsCount: colors.length,
      u_distortion: 0.85,
      u_swirl: 0.18,
      u_grainMixer: 0,
      u_grainOverlay: 0,
      u_fit: ShaderFitOptions.contain,
      u_rotation: 0,
      u_scale: 1.25,
      u_offsetX: 0,
      u_offsetY: 0,
      u_originX: 0.5,
      u_originY: 0.5,
      u_worldWidth: 0,
      u_worldHeight: 0,
    }),
    [colors.join()],
  );
  return (
    // Its colors are under it too, for a browser without WebGL, and for a swatch.
    <div
      className={className}
      aria-hidden
      style={{ overflow: "hidden", background: bgGradient(colors), forcedColorAdjust: swatch ? "none" : undefined, ...style }}
    >
      {draws && <ShaderMount ref={drawn} frame={from} width="100%" height="100%" fragmentShader={FRAGMENT} uniforms={uniforms} minPixelRatio={1} maxPixelCount={MAX_PIXELS} speed={speed} />}
    </div>
  );
}
