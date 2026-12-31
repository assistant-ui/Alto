// A wallpaper: color that flows slowly behind a page, as a phone's moving one. Each has a light look and a dark one,
// picked by hand; any other name makes its own. An entry of its own, as it brings Paper's shaders. It fills what it
// is put in. It holds still with `motion` off, and for who asked for less motion.
import { ShaderFitOptions, getShaderColorFromString, meshGradientFragmentShader } from "@paper-design/shaders";
import { ShaderMount } from "@paper-design/shaders-react";
import { useMemo, type CSSProperties } from "react";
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

export type BgProps = {
  /** One of BACKGROUNDS, or any name: the same one is the same wallpaper everywhere. */
  name: string;
  /** Its dark look. */
  dark?: boolean;
  /** Whether it flows. Off, it holds where it is. */
  motion?: boolean;
  /** A small picture without a shader. It keeps its colors even in a contrast theme. */
  swatch?: boolean;
  className?: string;
  style?: CSSProperties;
};

export function Bg({ name, dark = false, motion = true, swatch = false, className, style }: BgProps) {
  const colors = bgColors(name, dark);
  const calm = useCalm();
  const draws = useWebGL(!swatch);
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
      {draws && <ShaderMount width="100%" height="100%" fragmentShader={FRAGMENT} uniforms={uniforms} minPixelRatio={1} maxPixelCount={MAX_PIXELS} speed={calm || !motion ? 0 : 0.22} />}
    </div>
  );
}
