// What `shiki/langs` is in this build (vite.config.ts): only the grammars the examples' files are in (and bash, for the Agent run tab's commands), by the names
// @pierre/diffs asks for. Shiki's own list loads any of some 200 on demand, and the build would carry all of them,
// most of the gallery's size. A file in another language shows as plain text.
import type { LanguageRegistration } from "@shikijs/types";

type Loader = () => Promise<{ default: LanguageRegistration[] }>;

export const bundledLanguages: Record<string, Loader> = {
  bash: () => import("@shikijs/langs/bash"),
  css: () => import("@shikijs/langs/css"),
  html: () => import("@shikijs/langs/html"),
  javascript: () => import("@shikijs/langs/javascript"),
  json: () => import("@shikijs/langs/json"),
  markdown: () => import("@shikijs/langs/markdown"),
  tsx: () => import("@shikijs/langs/tsx"),
  typescript: () => import("@shikijs/langs/typescript"),
};
