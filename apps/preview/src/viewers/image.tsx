// Pictures: the whole of one to start with, and as large as wanted from there. Dragging moves it.
import "./media.css";
import { FitToScreenIcon } from "@hugeicons/core-free-icons";
import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { Tools, useKeys, useUrl, useWhole, Zoom, zoomBy, type ViewerProps } from "../viewer";

const LEAST = 0.02;
const MOST = 16;

export default function Picture(props: ViewerProps) {
  const { onReady, onFail } = props;
  const url = useUrl(useWhole(props));
  const scroller = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number }>();
  const [room, setRoom] = useState({ width: 1, height: 1 });
  /** Undefined: as large as shows all of it, and no larger than it is. */
  const [chosen, setChosen] = useState<number>();
  const whole = size ? Math.min(1, room.width / size.width, room.height / size.height) : 1;
  const scale = chosen ?? whole;

  useLayoutEffect(() => {
    const self = scroller.current!;
    const measure = () => {
      const style = getComputedStyle(self);
      setRoom({ width: self.clientWidth - Number.parseFloat(style.paddingLeft) * 2, height: self.clientHeight - Number.parseFloat(style.paddingTop) - Number.parseFloat(style.paddingBottom) });
    };
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(self);
    return () => sizes.disconnect();
  }, []);

  /** What stays where it is as the size changes: a point of the window, and the picture's point there. */
  const hold = useRef<{ x: number; y: number; u: number; v: number }>(undefined);
  const zoom = (to: number, x?: number, y?: number) => {
    const box = scroller.current!.getBoundingClientRect();
    const picture = scroller.current!.querySelector("img")?.getBoundingClientRect();
    if (!picture) return;
    const px = x ?? box.left + box.width / 2;
    const py = y ?? box.top + box.height / 2;
    hold.current = { x: px, y: py, u: (px - picture.left) / picture.width, v: (py - picture.top) / picture.height };
    setChosen(Math.min(MOST, Math.max(LEAST, to)));
  };
  useLayoutEffect(() => {
    const h = hold.current;
    const picture = scroller.current!.querySelector("img")?.getBoundingClientRect();
    if (!h || !picture) return;
    hold.current = undefined;
    scroller.current!.scrollBy(picture.left + h.u * picture.width - h.x, picture.top + h.v * picture.height - h.y);
  }, [scale]);

  // A pinch, on a trackpad, comes as a wheel with Ctrl. React's own wheel handler can't keep the page from zooming.
  const latest = useRef({ scale, zoom });
  latest.current = { scale, zoom };
  useLayoutEffect(() => {
    const self = scroller.current!;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      latest.current.zoom(latest.current.scale * Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
    };
    self.addEventListener("wheel", onWheel, { passive: false });
    return () => self.removeEventListener("wheel", onWheel);
  }, []);

  const drag = (e: PointerEvent<HTMLDivElement>) => {
    // A finger scrolls it already.
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    const self = e.currentTarget;
    self.setPointerCapture(e.pointerId);
    const move = (ev: globalThis.PointerEvent) => self.scrollBy(-ev.movementX, -ev.movementY);
    self.addEventListener("pointermove", move);
    self.addEventListener("lostpointercapture", () => self.removeEventListener("pointermove", move), { once: true });
  };

  useKeys((e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "+" || e.key === "=" || e.key === "-") return zoom(zoomBy(scale, e.key === "-" ? -1 : 1)), true;
    if (e.key === "0") return setChosen(undefined), true;
  });

  return (
    <div className="picture">
      <div ref={scroller} className="picture-scroll" tabIndex={0} aria-label={props.name} onPointerDown={drag} onDoubleClick={(e) => (chosen === undefined ? zoom(whole < 1 ? 1 : 2, e.clientX, e.clientY) : setChosen(undefined))}>
        {url && (
          <img
            src={url}
            alt={props.name}
            draggable={false}
            style={size && { width: size.width * scale, height: size.height * scale }}
            onLoad={(e) => {
              // A drawing (SVG) may say no size of its own.
              setSize({ width: e.currentTarget.naturalWidth || 800, height: e.currentTarget.naturalHeight || 600 });
              onReady();
            }}
            onError={() => onFail("This browser can't show this kind of picture.", "none")}
          />
        )}
      </div>
      {size && (
        <Tools label="Picture">
          <span className="fact">
            {size.width} × {size.height}
          </span>
          <span className="pill-line" />
          <Zoom scale={scale} fit={{ label: "Fit", icon: FitToScreenIcon, on: chosen === undefined }} onFit={() => setChosen(undefined)} onScale={(to) => zoom(to)} />
        </Tools>
      )}
    </div>
  );
}
