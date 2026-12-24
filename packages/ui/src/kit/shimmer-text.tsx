import type { ReactNode } from "react";
import { cx } from "./cx";

// A module of its own, with shimmer-text.css, so Alto's shell loads it without the rest of the kit.
/** Muted words with a band of light passing through them, while something is on its way. Words only: an icon in it is cut to its shape. With less motion asked for they stand still. */
export const ShimmerText = ({ className, children }: { className?: string; children: ReactNode }) => <span className={cx("shimmer-text", className)}>{children}</span>;
