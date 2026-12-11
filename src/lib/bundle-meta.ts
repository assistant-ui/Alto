import { Bundle } from "wbn";

export interface BundleMeta {
  /** Manifest name, else the primary document's <title>. */
  name?: string;
  /** The app icon as a data: URL. */
  icon?: string;
}

/** Icons bigger than this are skipped; the grid falls back to a monogram. */
const MAX_ICON_BYTES = 256 * 1024;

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

function pathOf(url: string, base = "/"): string {
  return new URL(url, new URL(base, "https://bundle.invalid/")).pathname;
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

/**
 * Reads the app's name and icon from a Web Bundle. The icon comes from, in
 * order: the web app manifest, `<link rel="apple-touch-icon">` or
 * `<link rel="icon">` in the primary document, then `/favicon.*`.
 * Throws if the bytes are not a Web Bundle.
 */
export function readBundleMeta(bytes: Uint8Array): BundleMeta {
  const bundle = new Bundle(bytes);
  const byPath = new Map(bundle.urls.map((u) => [pathOf(u), u]));
  const get = (path: string) => {
    const url = byPath.get(path);
    if (!url) return undefined;
    const res = bundle.getResponse(url);
    return res.status === 200 ? res : undefined;
  };
  const text = (path: string) => {
    const res = get(path);
    return res ? new TextDecoder().decode(res.body) : undefined;
  };

  const primaryPath = pathOf(bundle.primaryURL ?? "/");
  const html = text(primaryPath) ?? text("/index.html");
  const doc = html
    ? new DOMParser().parseFromString(html, "text/html")
    : undefined;

  const linkHref = (rel: string) =>
    doc
      ?.querySelector(`link[rel~="${rel}"][href]`)
      ?.getAttribute("href") ?? undefined;

  // Manifest: the one the page links (<link rel="manifest">), as the web finds it.
  let manifest: { name?: string; short_name?: string; icons?: ManifestIcon[] } | undefined;
  const linked = linkHref("manifest");
  const manifestPath = linked ? pathOf(linked, primaryPath) : undefined;
  const json = manifestPath && text(manifestPath);
  if (json) {
    try {
      manifest = JSON.parse(json);
    } catch {
      // Not JSON: the page's title and icons name the app.
    }
  }

  const iconPaths: string[] = [];
  const manifestIcons = (manifest?.icons ?? [])
    .filter((i) => i.src && (!i.purpose || i.purpose.split(/\s+/).includes("any")))
    .sort((a, b) => iconSize(b) - iconSize(a));
  for (const icon of manifestIcons) iconPaths.push(pathOf(icon.src!, manifestPath));
  for (const rel of ["apple-touch-icon", "icon"]) {
    const href = linkHref(rel);
    if (href && !href.startsWith("data:")) iconPaths.push(pathOf(href, primaryPath));
  }
  iconPaths.push("/favicon.svg", "/favicon.png", "/favicon.ico");

  let icon: string | undefined;
  for (const path of iconPaths) {
    const res = get(path);
    if (!res || res.body.length === 0 || res.body.length > MAX_ICON_BYTES) continue;
    const ext = path.split(".").pop()?.toLowerCase() ?? "";
    const type =
      res.headers["content-type"]?.split(";")[0] || ICON_TYPES[ext];
    if (!type?.startsWith("image/")) continue;
    icon = `data:${type};base64,${toBase64(res.body)}`;
    break;
  }

  const name =
    manifest?.short_name?.trim() ||
    manifest?.name?.trim() ||
    doc?.title.trim() ||
    undefined;
  return { name, icon };
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}
