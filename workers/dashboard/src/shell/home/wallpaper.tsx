// Home's wallpaper: the kit's, colour that flows slowly behind Home, in the look of the shell's
// theme. Its colours show at once, still; the shader that moves them is loaded after, over them. It goes on where it
// was when this device last had it on screen, and until the shader draws, a small picture of that moment is there.
// With Motion on, it flows while the window is in use and holds still after five seconds without input
// to spare the GPU. With Motion off, it always holds still.
import { lazy, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { LazyPart } from "../../components/error-boundary";
import type { BgHandle, BgMoment } from "alto-ui/kit/bg";
import { bgColors, bgGradient } from "alto-ui/kit/bg-colors";
import { deviceStore } from "../../platform/storage/device-store";
import { background, backgroundMotion, onThemeChanged, shellScheme } from "../theme";

const Bg = lazy(() => import("alto-ui/kit/bg").then((m) => ({ default: m.Bg })));

const REST_MS = 5_000;

/** The moment it was at, and in which look (`of`). */
const last = deviceStore<(BgMoment & { of: string }) | undefined>("alto:wallpaper", (kept) => {
  const { of, frame, still } = (kept ?? {}) as Record<string, unknown>;
  return typeof of === "string" && Number.isFinite(frame) && typeof still === "string" && /^data:image\/png;base64,[\w+/=]+$/.test(still) ? { of, frame: frame as number, still } : undefined;
});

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

/** The shader, over what it looked like when it was last here. It notes that as it goes, and as the page does. */
function Flowing({ name, dark, moving }: { name: string; dark: boolean; moving: boolean }) {
  const of = `${name} ${dark ? "dark" : "light"}`;
  const [from] = useState(last.read);
  const bg = useRef<BgHandle>(null);
  useLayoutEffect(() => {
    const note = () => {
      const now = bg.current?.now();
      if (now) last.change(() => ({ ...now, of }));
    };
    // A phone may end a hidden page with no word of it.
    const onHidden = () => document.visibilityState === "hidden" && note();
    window.addEventListener("pagehide", note);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      window.removeEventListener("pagehide", note);
      document.removeEventListener("visibilitychange", onHidden);
      note();
    };
  }, [of]);
  return (
    <div className="absolute inset-0" style={from?.of === of ? { background: `url(${from.still}) 0 0 / 100% 100%` } : undefined}>
      <LazyPart name="wallpaper">
        <Bg ref={bg} name={name} dark={dark} motion={moving} from={from?.frame} style={{ position: "absolute", inset: 0, background: "none" }} />
      </LazyPart>
    </div>
  );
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
      {!still && <Flowing name={name} dark={dark} moving={moving} />}
    </div>
  );
}
