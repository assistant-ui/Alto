// The design system's SkeletonReveal: a placeholder that gives way to the real thing, with no jump in layout.
import { useLayoutEffect, useState, type CSSProperties, type ReactNode } from "react";
import { pageSkeletonLines, pageSkeletonRow } from "./looks";

/** How long loading goes on before the skeleton shows: faster than this, nothing shows and the content just appears. */
const WAIT_MS = 300;
/** The cross-fade from the skeleton to the content. */
const FADE_MS = 400;

/** One shape of a skeleton: a line by default; `radius` and a height make a tile. */
export function Skeleton({ width, height, radius }: { width?: number | string; height?: number | string; radius?: number | string }) {
  return <span className="skeleton block flex-none h-3 rounded-xs bg-accent [animation:skeleton-pulse_900ms_ease-in-out_infinite_alternate] motion-reduce:[animation:none]!" style={{ width, height, borderRadius: radius } as CSSProperties} />;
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
    // The design system's SkeletonReveal: shapes that pulse while something loads, then cross-fade into it over 400ms
    // with a 2px blur. Both share one grid cell, so nothing jumps.
    <div className="reveal grid [&>*]:[grid-area:1_/_1] [&>*]:min-w-0" data-phase={phase} aria-busy={loading || undefined}>
      {(phase === "skeleton" || phase === "fade") && (
        <div className="reveal-skeleton pointer-events-none [transition:opacity_400ms_ease-in-out] [.reveal[data-phase='fade']_&]:opacity-0 motion-reduce:[transition:none]!" aria-hidden>
          {skeleton}
        </div>
      )}
      <div className="reveal-content [transition:opacity_400ms_ease-in-out,filter_400ms_ease-in-out] [.reveal[data-phase='wait']_&]:opacity-0 [.reveal[data-phase='wait']_&]:[filter:blur(2px)] [.reveal[data-phase='wait']_&]:invisible [.reveal[data-phase='wait']_&]:[transition:none] [.reveal[data-phase='skeleton']_&]:opacity-0 [.reveal[data-phase='skeleton']_&]:[filter:blur(2px)] [.reveal[data-phase='skeleton']_&]:invisible [.reveal[data-phase='skeleton']_&]:[transition:none] motion-reduce:[transition:none]!">{children}</div>
    </div>
  );
}

/**
 * Said where a page shows what it has so far with no skeleton for the rest: more is loading. Nothing to see, and beside
 * the words that say it, as a screen reader holds back what is in a busy element. No picture is kept of a page that has
 * one (shell/tabs/page-pictures.tsx).
 */
export const Loads = () => <span aria-busy="true" hidden />;

/**
 * A page that is coming, when what it holds isn't known yet (an app that is opening, a link being followed, a page's
 * code on its way): a title, two lines, a field, and three rows.
 */
export function PageSkeleton() {
  return (
    // A page that is coming: a title, lines, a field and rows, in a column down the middle of where the page will be.
    // Its rows are a list's too, while that is read.
    <div className="page-skeleton w-full max-w-180 mx-auto flex flex-col gap-3 p-6">
      <Skeleton width={96} height={24} />
      <Skeleton width="72%" />
      <Skeleton width="56%" />
      <Skeleton width="100%" height={32} radius="var(--radius-full)" />
      {[64, 48, 72].map((width) => (
        <span key={width} className={pageSkeletonRow}>
          <Skeleton width={36} height={36} radius="var(--radius-md)" />
          <span className={pageSkeletonLines}>
            <Skeleton width={72} />
            <Skeleton width={`${width}%`} />
          </span>
        </span>
      ))}
    </div>
  );
}

/**
 * A skeleton alone, where what it stands for takes its place by itself (another branch, a page that leaves, a lazy
 * part's fallback): it shows once the wait has gone on a moment, as SkeletonReveal's does. `label`: what a screen
 * reader hears meanwhile, in place of words on the page. With no children, a page's.
 */
export function SkeletonWait({ label, className, children = <PageSkeleton /> }: { label: string; className?: string; children?: ReactNode }) {
  return (
    <div className={className} role="status" aria-label={label}>
      <SkeletonReveal loading skeleton={children}>
        {null}
      </SkeletonReveal>
    </div>
  );
}
