// What a file is, by its name and else its type: the page picks its viewer by it, and the agents' tools say it.

export type Kind = "pdf" | "video" | "audio" | "image" | "table" | "text" | "other";

const BY_EXTENSION: Record<Exclude<Kind, "other">, string> = {
  pdf: "pdf",
  video: "mp4 m4v mov webm ogv mkv",
  audio: "mp3 m4a aac wav flac ogg oga opus weba",
  image: "png jpg jpeg gif webp avif svg bmp ico heic heif tif tiff",
  table: "csv tsv",
  text: "txt md markdown json jsonc jsonl ndjson log xml html htm css scss js mjs cjs jsx ts mts cts tsx py rb rs go java kt kts swift c h cc cpp cxx hpp cs php sh bash zsh sql yml yaml toml ini cfg conf env diff patch vue srt vtt tex",
};
const KINDS = new Map(Object.entries(BY_EXTENSION).flatMap(([kind, all]) => all.split(" ").map((ext) => [ext, kind as Kind] as const)));
const NAMES = new Set(["dockerfile", "makefile", "gemfile", "rakefile", "license", "readme"]);

/** A name's extension, lowercase, without its dot; "" when it has none. */
export const extensionOf = (name: string): string => /[^.]\.([^.]+)$/.exec(name)?.[1]!.toLowerCase() ?? "";

export function kindOf(name: string, type: string): Kind {
  const known = KINDS.get(extensionOf(name));
  if (known) return known;
  if (NAMES.has(name.toLowerCase())) return "text";
  if (type === "application/pdf") return "pdf";
  if (type === "text/csv" || type === "text/tab-separated-values") return "table";
  const [family] = type.split("/");
  if (family === "video" || family === "audio" || family === "image" || family === "text") return family;
  return type === "application/json" ? "text" : "other";
}
