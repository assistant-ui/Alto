// Home's wallpaper: the kit's, colour that flows slowly behind Home, in the look of the shell's
// theme. Its colours show at once, still; the shader that moves them is loaded after, over them.
// With Motion on, it flows while the window is in use and holds still after five seconds without input
// to spare the GPU. With Motion off, it always holds still.
import { lazy, useEffect, useState, useSyncExternalStore } from "react";
import { LazyPart } from "../../components/error-boundary";
import { bgColors, bgGradient } from "alto-ui/kit/bg-colors";
import { background, backgroundMotion, onThemeChanged, shellScheme } from "../theme";

const Bg = lazy(() => import("alto-ui/kit/bg").then((m) => ({ default: m.Bg })));

const REST_MS = 5_000;

function useMoving(enabled: boolean) {
  const [moving, setMoving] = useState(enabled);
  useEffect(() => {
    if (!enabled) return;
    let until = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const rest = () => {
      const left = until - performance.now();
      if (left > 0) return void (timer = setTimeout(rest, left));
      timer = undefined;
      setMoving(false);
    };
    const wake = () => {
      until = performance.now() + REST_MS;
      if (timer !== undefined) return;
      setMoving(true);
      timer = setTimeout(rest, REST_MS);
    };
    wake();
    const events = ["pointermove", "pointerdown", "keydown", "wheel", "focus"];
    for (const event of events) window.addEventListener(event, wake, { passive: true, capture: true });
    return () => {
      clearTimeout(timer);
      for (const event of events) window.removeEventListener(event, wake, true);
    };
  }, [enabled]);
  return enabled && moving;
}

/** Behind the header and the page, on the pane, so it stays put while Home scrolls over it. Nothing for no background. `still`: its colours alone, with nothing drawing, for a page that isn't seen. */
export function Wallpaper({ still }: { still?: boolean }) {
  const name = useSyncExternalStore(onThemeChanged, background);
  const motion = useSyncExternalStore(onThemeChanged, backgroundMotion);
  const dark = useSyncExternalStore(onThemeChanged, shellScheme) === "dark";
  const moving = useMoving(motion && !still && name !== "none");
  if (name === "none") return null;
  const palette = import.meta.env.ALTO_FIRST_HOME ? bgColors(name).map((light, i) => `light-dark(${light}, ${bgColors(name, true)[i]})`) : bgColors(name, dark);
  return (
    // Home's wallpaper: colour that flows slowly, the person's pick in Customize. On the pane, behind the
    // header and the page, so it stays put while Home scrolls over it; a press goes through it.
    <div className="wallpaper absolute inset-0 overflow-hidden pointer-events-none" aria-hidden style={{ background: bgGradient(palette) }}>
      {!still && (
        <LazyPart name="wallpaper">
          <Bg name={name} dark={dark} motion={moving} style={{ position: "absolute", inset: 0 }} />
        </LazyPart>
      )}
    </div>
  );
}
