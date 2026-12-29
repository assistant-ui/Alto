import { Slider, SliderControl, SliderIndicator, SliderThumb, SliderTrack } from "@ui-sdk/react/slider";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { cx } from "./cx";
import "./scrubber.css";

type Value = number | [number, number];

/**
 * A number, or two for a range, to drag along a track that has its name and value in it. `format`: how a value reads.
 * `ticks`: a mark at each step. `bare`: only the track, where the words beside it name it. `vertical`: it goes up, its name under it.
 */
export function Scrubber<V extends Value>({ label, value, onChange, onDone, min = 0, max = 100, step = 1, format = String, ticks, bare, vertical, disabled }: { label: string; value: V; onChange: (value: V) => void; onDone?: (value: V) => void; min?: number; max?: number; step?: number; format?: (value: number) => string; ticks?: boolean; bare?: boolean; vertical?: boolean; disabled?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const range = typeof value !== "number";
  const values: number[] = typeof value === "number" ? [value] : value;
  // A handle that comes to the words gives way to them.
  useLayoutEffect(() => {
    if (bare || vertical) return;
    const place = () => {
      const [name, reading] = [...root.current!.querySelectorAll(".scrubber-words > span")].map((word) => word.getBoundingClientRect());
      for (const thumb of root.current!.querySelectorAll(".scrubber-thumb")) {
        const box = thumb.getBoundingClientRect();
        const over = [name!, reading!].some((word) => box.right > word.left - 4 && box.left < word.right + 4);
        thumb.classList.toggle("is-under", over);
      }
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(root.current!);
    return () => observer.disconnect();
  });
  return (
    <Slider
      ref={root}
      className={cx("scrubber", range && "is-range", bare && "is-bare", vertical && "is-vertical")}
      value={value as number | number[]}
      onValueChange={(to) => onChange(to as V)}
      onValueCommit={(to) => onDone?.(to as V)}
      min={min}
      max={max}
      step={step}
      format={format}
      orientation={vertical ? "vertical" : "horizontal"}
      thumbAlignment="edge"
      disabled={disabled}
      aria-label={range ? label : undefined}
    >
      <SliderControl className="scrubber-control">
        <SliderTrack className="scrubber-track">
          <SliderIndicator className="scrubber-fill" />
          {ticks && (
            <span className="scrubber-ticks" aria-hidden>
              {Array.from({ length: Math.round((max - min) / step) + 1 }, (_, i) => (
                <i key={i} />
              ))}
            </span>
          )}
          {values.map((_, i) => (
            <SliderThumb key={i} index={i} className="scrubber-thumb" aria-label={range ? `${label}, ${i ? "to" : "from"}` : label} />
          ))}
        </SliderTrack>
        {!bare && (
          <span className="scrubber-words" aria-hidden>
            {!vertical && <span>{label}</span>}
            <span>{values.map(format).join(" – ")}</span>
          </span>
        )}
      </SliderControl>
      {vertical && !bare && (
        <span className="scrubber-name" aria-hidden>
          {label}
        </span>
      )}
    </Slider>
  );
}

/** Several scrubbers that belong together, one on the other. */
export function ScrubberStack({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="scrubbers" role="group" aria-label={label}>
      {children}
    </div>
  );
}
