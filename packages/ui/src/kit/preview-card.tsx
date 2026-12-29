// The card a PreviewList (preview-list.tsx) shows beside the name pointed at, and a Sidebar (sidebar.tsx) beside its row: the
// pictures roll from one name to the next, as on the inside of a drum. Under names in a line, as Alto's tabs, they roll sideways.
import type { CSSProperties, ReactNode } from "react";
import { cx } from "./cx";
import "./preview-card.css";

/**
 * `faces`: the pictures, in the names' order, by their keys. `at`: the one in front, by its place. `to`: where the card
 * goes along the names, as CSS has it: how far down its middle is, or with `across`, for names side by side, how far
 * along its start is. `front`: what lies over the picture in front and doesn't turn with it. `foot`: under the pictures,
 * such as the name in full. `out`: it is going.
 */
export function PreviewCard({ at, to, across, faces, front, foot, out, className, style }: { at: number; to: string; across?: boolean; faces: { key: string; face: (near: boolean) => ReactNode }[]; front?: ReactNode; foot?: ReactNode; out?: boolean; className?: string; style?: CSSProperties }) {
  // The pictures go round, so the first has one above it too. Fewer than four would cross in front.
  const from = (i: number) => {
    const by = i - at;
    const half = faces.length / 2;
    return faces.length < 4 ? by : by > half ? by - faces.length : by < -half ? by + faces.length : by;
  };
  return (
    <div className={cx("preview-card", across && "is-across", className)} data-out={out || undefined} style={{ ...style, "--to": to } as CSSProperties} aria-hidden inert>
      <div className="preview-drum">
        {faces.map(({ key, face }, i) => {
          const near = Math.abs(from(i)) <= 1;
          return (
            <div key={key} className="preview-face" data-far={!near || undefined} style={{ "--from": from(i) } as CSSProperties}>
              {face(near)}
            </div>
          );
        })}
        {front && <div className="preview-front">{front}</div>}
      </div>
      {foot && <div className="preview-foot">{foot}</div>}
    </div>
  );
}
