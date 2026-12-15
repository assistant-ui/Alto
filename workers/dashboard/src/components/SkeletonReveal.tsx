// The design system's SkeletonReveal: a placeholder that gives way to the real thing, with no jump in layout.
import { useLayoutEffect, useState, type CSSProperties, type ReactNode } from "react";

/** How long loading goes on before the skeleton shows: faster than this, nothing shows and the content just appears. */
const WAIT_MS = 300;
/** The cross-fade from the skeleton to the content (styles.css .reveal). */
const FADE_MS = 400;

/** One shape of a skeleton: a line by default; `radius` and a height make a tile. */
export function Skeleton({ width, height, radius }: { width?: number | string; height?: number | string; radius?: number | string }) {
  return <span className="skeleton" style={{ width, height, borderRadius: radius } as CSSProperties} />;
}

/**
 * `skeleton` pulses while `loading` (once it has gone on a moment), then cross-fades into the children. Draw the
 * skeleton to the content's own shape. Both share one grid cell while the skeleton is there. For loading only.
 */
export function SkeletonReveal({ loading, skeleton, children }: { loading: boolean; skeleton: ReactNode; children: ReactNode }) {
  // "wait": loading, nothing shown yet. "skeleton": shown. "fade": loaded, the skeleton fading out. "done": gone.
  const [phase, setPhase] = useState<"wait" | "skeleton" | "fade" | "done">(loading ? "wait" : "done");
  // Before paint, so the content never shows for a frame ahead of its skeleton.
  useLayoutEffect(() => {
    if (loading) {
      setPhase("wait");
      const t = setTimeout(() => setPhase("skeleton"), WAIT_MS);
      return () => clearTimeout(t);
    }
    // Loaded before the skeleton showed: the content appears at once.
    setPhase((p) => (p === "skeleton" ? "fade" : "done"));
    const t = setTimeout(() => setPhase("done"), FADE_MS);
    return () => clearTimeout(t);
  }, [loading]);

  return (
    <div className="reveal" data-phase={phase} aria-busy={loading || undefined}>
      {(phase === "skeleton" || phase === "fade") && (
        <div className="reveal-skeleton" aria-hidden>
          {skeleton}
        </div>
      )}
      <div className="reveal-content">{children}</div>
    </div>
  );
}
