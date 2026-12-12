import { findManifestAt } from "./swbn/boot-manifest.ts";
import { pathOfUrl, readWbn, type WbnResponse } from "./swbn/wbn.ts";

export interface BundleMeta {
  /** Manifest name, else the primary document's <title>. */
  name?: string;
  /** The app icon as a data: URL. */
  icon?: string;
}

/** Icons bigger than this are skipped; the grid falls back to a monogram. */
export const MAX_ICON_BYTES = 256 * 1024;

const ICON_TYPES: Record<string, string> = {
  svg: "image/svg+xml",
  png: "image/png",
  ico: "image/x-icon",
  webp: "image/webp",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
};

interface ManifestIcon {
  src?: string;
  sizes?: string;
  type?: string;
  purpose?: string;
}

/** Biggest declared size of an icon; `any` (SVG) wins. */
function iconSize(icon: ManifestIcon): number {
  if (!icon.sizes) return 0;
  return Math.max(
    ...icon.sizes
      .split(/\s+/)
      .map((s) => (s === "any" ? Infinity : Number(s.split("x")[0]) || 0)),
  );
}

/** Choose the icon using just the file list. A hosted bundle only needs to fetch the chosen file. */
export function bundleMeta<T extends WbnResponse>(
  text: (path: string) => string | undefined,
  files: ReadonlyMap<string, T>,
  primaryPath: string,
) {
  const html = text(primaryPath) ?? text("/index.html");
  const doc = html
    ? new DOMParser().parseFromString(html, "text/html")
    : undefined;

  const linkHref = (rel: string) =>
    doc
      ?.querySelector(`link[rel~="${rel}"][href]`)
      ?.getAttribute("href") ?? undefined;

  // The manifest boot and deploy read (findManifestAt); its path resolves its icons' srcs.
  const found = findManifestAt(text, primaryPath);
  const manifest = found?.manifest as { name?: string; short_name?: string; icons?: ManifestIcon[] } | undefined;
  const manifestPath = found?.path;

  const iconPaths: string[] = [];
  const manifestIcons = (manifest?.icons ?? [])
    .filter((i) => i.src && (!i.purpose || i.purpose.split(/\s+/).includes("any")))
    .sort((a, b) => iconSize(b) - iconSize(a));
  for (const icon of manifestIcons) iconPaths.push(pathOfUrl(icon.src!, manifestPath));
  for (const rel of ["apple-touch-icon", "icon"]) {
    const href = linkHref(rel);
    if (href && !href.startsWith("data:")) iconPaths.push(pathOfUrl(href, primaryPath));
  }
  iconPaths.push("/favicon.svg", "/favicon.png", "/favicon.ico");

  const name =
    manifest?.short_name?.trim() ||
    manifest?.name?.trim() ||
    doc?.title.trim() ||
    undefined;
  for (const path of iconPaths) {
    const file = files.get(path);
    if (!file || file.status !== 200 || !file.length || file.length > MAX_ICON_BYTES) continue;
    const ext = path.split(".").pop()?.toLowerCase() ?? "";
    const type = file.headers["content-type"]?.split(";")[0] || ICON_TYPES[ext];
    if (type?.startsWith("image/")) return { name, manifest: found?.manifest, icon: { file, type } };
  }
  return { name, manifest: found?.manifest };
}

/**
 * Reads the app's name and icon from a Web Bundle. The icon comes from, in
 * order: the web app manifest, `<link rel="apple-touch-icon">` or
 * `<link rel="icon">` in the primary document, then `/favicon.*`.
 * Throws if the bytes are not a Web Bundle.
 */
export function readBundleMeta(bytes: Uint8Array): BundleMeta {
  const { primary, byPath } = readWbn(bytes);
  const { name, icon } = bundleMeta((path) => {
    const file = byPath.get(path);
    return file?.status === 200 ? new TextDecoder().decode(file.body) : undefined;
  }, byPath, primary ?? "/");
  return { name, icon: icon && iconDataUrl(icon.type, icon.file.body) };
}

export function iconDataUrl(type: string, bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return `data:${type};base64,${btoa(binary)}`;
}
