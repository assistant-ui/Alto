import { devUpdateOrigins } from "../../../../../packages/app-bundle/src/swbn/updates";

/**
 * Local feeds and servers the dev server also takes apps, bundles and updates from, besides public https hosts
 * (VITE_ALTO_DEV_UPDATE_ORIGINS; none when unset). A production build has none.
 */
export const DEV_ORIGINS: readonly string[] = import.meta.env?.DEV
  ? devUpdateOrigins(import.meta.env.VITE_ALTO_DEV_UPDATE_ORIGINS as string | undefined)
  : [];
