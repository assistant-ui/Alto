import { firstLetter } from "alto-ui/first-letter";
import type { CSSProperties } from "react";
import type { App } from "./store";

/** Hues that read well as pale tiles, light and dark, each far from the one before. */
const HUES = [50, 165, 285, 220, 25, 145, 320, 255];

/** Each app's hue, by its slug: in the order they were made, so apps differ and a new one changes no other's. */
export const huesOf = (apps: App[]) => new Map([...apps].sort((a, b) => a.created - b.created || a.slug.localeCompare(b.slug)).map((a, i) => [a.slug, HUES[i % HUES.length]!]));

/** An app's first letter on its hue: the store keeps no icons. `cover`: as wide as what it is in. */
export const AppTile = ({ name, hue, cover }: { name: string; hue?: number; cover?: boolean }) => (
  <span className={cover ? "app-tile is-cover" : "app-tile"} style={{ "--hue": hue } as CSSProperties} aria-hidden>
    {firstLetter(name)}
  </span>
);
