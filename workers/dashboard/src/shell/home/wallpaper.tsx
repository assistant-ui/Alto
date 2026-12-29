// Home's wallpaper (src/lib/theme.ts): the kit's, colour that flows slowly behind Home, in the look of the shell's
// theme. Its colours show at once, still; the shader that moves them is loaded after, over them. With Motion off
// (Customize, on Home and a new tab: shell/panels/more-panel.tsx) it holds still.
import { lazy, useSyncExternalStore } from "react";
import { LazyPart } from "../../components/error-boundary";
import { bgColors, bgGradient } from "alto-ui/kit/bg-colors";
import { background, backgroundMotion, onThemeChanged, shellScheme } from "../../lib/theme";

const Bg = lazy(() => import("alto-ui/kit/bg").then((m) => ({ default: m.Bg })));

/** Behind the header and the page, on the pane, so it stays put while Home scrolls over it. Nothing for no background. `still`: its colours alone, with nothing drawing, for a page that isn't seen. */
export function Wallpaper({ still }: { still?: boolean }) {
  const name = useSyncExternalStore(onThemeChanged, background);
  const motion = useSyncExternalStore(onThemeChanged, backgroundMotion);
  const dark = useSyncExternalStore(onThemeChanged, shellScheme) === "dark";
  if (name === "none") return null;
  const palette = import.meta.env.ALTO_FIRST_HOME ? bgColors(name).map((light, i) => `light-dark(${light}, ${bgColors(name, true)[i]})`) : bgColors(name, dark);
  return (
    // Home's wallpaper: colour that flows slowly, the person's pick in Customize. On the pane, behind the
    // header and the page, so it stays put while Home scrolls over it; a press goes through it.
    <div className="wallpaper absolute inset-0 overflow-hidden pointer-events-none" aria-hidden style={{ background: bgGradient(palette) }}>
      {!still && (
        <LazyPart name="wallpaper">
          <Bg name={name} dark={dark} motion={motion} style={{ position: "absolute", inset: 0 }} />
        </LazyPart>
      )}
    </div>
  );
}
