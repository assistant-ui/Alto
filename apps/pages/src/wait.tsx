// What the app shows while a page is on its way: the shape the page had last on this device. It is apart from the page
// (main.tsx), whose code is on its way too.
import { Skeleton } from "alto-ui/kit";
import { useLayoutEffect, useRef, useState } from "react";
import type { Kind, PageLook } from "../shared/doc";
import { usePrefs, type Prefs } from "./prefs";

/**
 * A page's shape as it was the last time it was open on this device, for the skeleton it opens behind: what is over
 * its title, how wide the title is, and each block the window has room for: its kind, how many lines it takes, and how
 * far its last line goes (a hundredth of the column each), with how wide the column was (`col`), since a narrower one
 * takes more lines. It is a cache: with none kept, the skeleton is a plain page.
 */
export type Shape = { look?: PageLook; project?: boolean; cover: boolean; crumbs?: boolean; icon: boolean; adds: boolean; skill?: number; details?: number; title: number; col?: number; rows: { kind: Kind; indent?: number; lines: number; last: number; high?: number }[] };
const PLAIN: Shape = { cover: false, icon: false, adds: true, title: 180, rows: [100, 92, 97, 58].map((last) => ({ kind: "text", lines: 1, last })) };
export const shapeKey = (file: string) => `pages.shape.${file}`;
export function shapeOf(file: string): Shape {
  try {
    const kept = JSON.parse(localStorage.getItem(shapeKey(file)) ?? "null") as Shape | null;
    if (kept && Array.isArray(kept.rows) && kept.rows.every((row) => typeof row.kind === "string")) return kept;
  } catch {
    // Nothing kept that can be read.
  }
  return PLAIN;
}

/** How a page is drawn: as the file has it set, and as this person likes pages. Its color is the document's, so what floats over it stands on it too. */
export function drawnAs(prefs: Prefs, look: PageLook = {}) {
  return { "data-size": prefs.size, "data-width": prefs.width, "data-font": look.font, "data-spacing": look.spacing, "data-center": look.center };
}
export const paper = (look: PageLook) => (look.paper ? (document.documentElement.dataset.paper = look.paper) : delete document.documentElement.dataset.paper);

/** The page's shape while it is on its way: what was over its title, its title and its blocks, each where it will be. */
export function Wait({ shape }: { shape?: Shape }) {
  const [prefs] = usePrefs();
  // The column may be another width than when the shape was kept: the words then fill more lines of it, or fewer.
  const doc = useRef<HTMLDivElement>(null);
  const [col, setCol] = useState<number>();
  useLayoutEffect(() => setCol(doc.current?.clientWidth), [shape]);
  useLayoutEffect(() => void (shape?.look && paper(shape.look)), [shape]);
  const fit = shape?.col && col ? shape.col / col : 1;
  const rows = (shape?.rows ?? []).map((row) => {
    const words = ((row.lines - 1) * 100 + row.last) * fit;
    const lines = Math.max(1, Math.ceil(words / 100));
    return row.lines && row.last && fit !== 1 ? { ...row, lines, last: Math.round(words - (lines - 1) * 100) } : row;
  });
  return (
    <div className="page wait" {...drawnAs(prefs, shape?.look)}>
      {/* Which page it is comes in a moment: until then there is no shape to draw, and a wrong one would jump. */}
      {shape && (
        <div className={shape.project ? "sheet is-project" : "sheet"}>
          {shape.project && <div className="sandbox-head" />}
          <div className="head">
            {shape.cover && (
              <div className="cover">
                <Skeleton width="100%" height="100%" radius={16} />
              </div>
            )}
            {shape.icon && (
              <div className="wait-icon">
                <Skeleton width={48} height={48} radius={12} />
              </div>
            )}
            {shape.adds && <div className="adds" />}
            {shape.crumbs && (
              <div className="crumbs">
                <Skeleton width={120} height={12} />
              </div>
            )}
          </div>
          <div className="wait-title">
            <Skeleton width={shape.title} height={26} radius={8} />
          </div>
          {!!shape.skill && (
            <div className="skill" style={{ height: shape.skill }}>
              <Skeleton width={56} height={20} radius={999} />
              <Skeleton width="60%" height={12} />
            </div>
          )}
          {/* Its details, as high as they were: the line of who and when, and where there was a second row, tags. */}
          {!!shape.details && (
            <div className="details" style={{ height: shape.details }}>
              <p className="byline">
                <Skeleton width={18} height={18} radius={999} />
                <Skeleton width={190} height={12} />
              </p>
              {shape.details >= 40 && (
                <div className="tag-list">
                  <Skeleton width={76} height={28} radius={999} />
                  <Skeleton width={68} height={28} radius={999} />
                </div>
              )}
            </div>
          )}
          {/* The blocks' own elements and styles, with a bar for each line of words: each is as high as it will be. */}
          <div ref={doc} className="doc">
            {rows.map((row, i) =>
              row.kind === "divider" ? (
                <hr key={i} className="blk" />
              ) : row.kind === "table" || row.kind === "grid" || row.kind === "example" || row.kind === "media" ? (
                // A table waits as one piece, as high as it was, and so do a grid, an example and a picture.
                <div key={i} className="blk" data-kind={row.kind} style={{ height: row.high }}>
                  <Skeleton width="100%" height="100%" radius={10} />
                </div>
              ) : row.kind === "sandbox" ? (
                // A sandbox waits as its card, empty.
                <div key={i} className="blk" data-kind="sandbox" />
              ) : row.kind === "app" ? (
                <div key={i} className="blk" data-kind="app" />
              ) : (
                <div key={i} className="blk" data-kind={row.kind} data-indent={row.indent}>
                  {Array.from({ length: row.lines }, (_, line) => (
                    <span key={line} className="wait-line">
                      {(line < row.lines - 1 || row.last > 0) && <Skeleton width={`${line < row.lines - 1 ? 100 : row.last}%`} height="0.7em" />}
                    </span>
                  ))}
                </div>
              ),
            )}
          </div>
        </div>
      )}
    </div>
  );
}
