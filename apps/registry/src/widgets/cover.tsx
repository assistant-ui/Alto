// A cover for any word: one of the kit's wallpapers, or the word's own colors, flowing, with one of the critters on it.
import { Critter, type CritterName } from "alto-ui/kit";
import { Bg } from "alto-ui/kit/bg";
import type { CSSProperties } from "react";
import "./cover.css";

/** `color`: another one than the critter's own. */
export type By = { name: string; critter: CritterName; color?: string };

/** `beat`: how long one is, in seconds, while it plays: the critter nods to it. `still`: only the colors, for a small one. */
export const Cover = ({ look, by, size, beat, still }: { look: string; by: By; size: number; beat?: number; still?: boolean }) => (
  <div className="cover" data-beat={beat ? true : undefined} style={{ "--beat": `${beat ?? 1}s`, width: size, height: size } as CSSProperties} aria-hidden>
    <Bg name={look} swatch={still} style={{ width: "100%", height: "100%" }} />
    <Critter name={by.critter} color={by.color} size={size * 0.66} />
  </div>
);
