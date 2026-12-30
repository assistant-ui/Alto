// @alto-os/sdk/pack: packs an app's folder into an unsigned .wbn,
// for a site's build to embed (an unsigned bundle's identity is its URL, so it
// must be served from the embedding site itself). Node only; the package's
// bin has the same step as `alto-sdk pack <dir> --out app.wbn` (cli.ts).
//
//   import { pack } from "@alto-os/sdk/pack";
//   const { out } = await pack({ dir: "assistant/dist", out: "public/apps/assistant.[hash].wbn" });
//
// Imports carry .ts so Node can run this file with type stripping.
import { packApp, type PackOptions, type PackResult } from "./build/pack-app.ts";

export type { PackOptions, PackResult };

/**
 * Packs `dir` into a .wbn at `out`. `/index.html` is also served at `/`, the primary URL. The bundle `out` names (any
 * "[hash]" of it) stays out, so a folder packs into itself again unchanged. With no web app manifest in the folder, the
 * bundle gets a default /manifest.webmanifest. Where the page doesn't link the manifest, the page in the bundle does.
 * The folder stays as it is. What it left out, and what a page loads that it doesn't have, comes back as `notes`, for you
 * to print.
 */
export const pack = (options: PackOptions): Promise<PackResult> => packApp(options, true);
