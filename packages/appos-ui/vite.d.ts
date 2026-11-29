import type { Plugin } from "vite";

/** The file names served at /__appos/fonts/: every file in appos-ui's fonts folder. */
export declare function apposUiFontFiles(): string[];
/** appos-ui's fonts at /__appos/fonts/: answered by the dev server, emitted by a build (vite.js). */
export declare function apposUiFonts(): Plugin;
