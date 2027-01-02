// What a plain file is (a picture, a PDF, a video), by its name and else its type: Preview picks its viewer by it and tells agents.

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
/** .env and its usual others, which have no extension to tell by. Not any .env.*: .env.gpg isn't text. */
const ENV = /^\.env(\.(local|example|sample|template|development|production|staging|test))*$/i;

/** A name's extension, lowercase, without its dot; "" when it has none. */
export const extensionOf = (name: string): string => /[^.]\.([^.]+)$/.exec(name)?.[1]!.toLowerCase() ?? "";

export function kindOf(name: string, type: string): Kind {
  const known = KINDS.get(extensionOf(name));
  if (known) return known;
  if (NAMES.has(name.toLowerCase()) || ENV.test(name)) return "text";
  if (type === "application/pdf") return "pdf";
  if (type === "text/csv" || type === "text/tab-separated-values") return "table";
  const [family] = type.split("/");
  if (family === "video" || family === "audio" || family === "image" || family === "text") return family;
  return type === "application/json" ? "text" : "other";
}

/** The extension of the app whose files are plain files (Preview): such a file goes by its own name, `photo.png`. */
const PLAIN = "preview";
const plain = (app: { ext?: string }, name: string | undefined): string => (app.ext === PLAIN && name ? extensionOf(name) : "");
/** The kind of a plain file; undefined for any other app's, or one with no extension to tell by. */
export const plainKind = (app: { ext?: string }, name: string | undefined): Kind | undefined => (plain(app, name) ? kindOf(name!, "") : undefined);
/** What is shown after a file's name: its app's extension, or nothing for a plain file, whose name ends in its own. */
export const shownExtension = (app: { ext?: string }, name: string | undefined): string | undefined => (plain(app, name) ? undefined : app.ext);
/** The same with its dot, for a search that finds a file by its name as it shows (nameMatch). */
export const shownEnding = (app: { ext?: string }, name: string): string | undefined => {
  const ext = shownExtension(app, name);
  return ext && `.${ext}`;
};

/** A file's name in two, for a <wbr> between them, so where it wraps the ending stays whole: a plain file's own, which `name` ends in, or its app's, for show (`ext`). */
export function nameParts(app: { ext?: string }, name: string): { stem: string; ending: string; ext?: true } {
  const own = plain(app, name);
  if (/^[a-z0-9]{1,16}$/.test(own)) return { stem: name.slice(0, -own.length - 1), ending: name.slice(-own.length - 1) };
  const ext = shownExtension(app, name);
  return ext ? { stem: name, ending: `.${ext}`, ext: true } : { stem: name, ending: "" };
}

const WORDS: Record<Exclude<Kind, "other">, string> = { pdf: "PDF", video: "Video", audio: "Audio", image: "Image", table: "Table", text: "Text" };
/** What a plain file is, in a word: "Image", or for one with no viewer "ZIP file". */
export const plainWord = (app: { ext?: string }, name: string | undefined): string | undefined => {
  const kind = plainKind(app, name);
  return kind && (kind === "other" ? `${extensionOf(name!).toUpperCase()} file` : WORDS[kind]);
};
