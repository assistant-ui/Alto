import { useEffect, useState } from "react";

// Image blobs for image notes, in IndexedDB keyed by the note's `blob` id
// (localStorage is too small for pictures). Imports are downscaled to at
// most 2048 px on the long edge. SVG is kept as it is and only ever shown
// through <img>, so its scripts never run.

const DB = "appos-canvas-images";
const STORE = "blobs";
const MAX_EDGE = 2048;
/** Images already small enough (and this light) are kept as they are (GIFs keep moving). */
const KEEP_BYTES = 1_000_000;

const IMAGE_TYPES = /^image\/(png|jpe?g|gif|webp|svg\+xml)$/;
const IMAGE_NAME = /\.(png|jpe?g|gif|webp|svg)$/i;
export const isImageFile = (f: File) => IMAGE_TYPES.test(f.type) || (!f.type && IMAGE_NAME.test(f.name));

let db: Promise<IDBDatabase> | undefined;
function open(): Promise<IDBDatabase> {
  db ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return db;
}

function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const t = d.transaction(STORE, mode);
        const req = run(t.objectStore(STORE));
        t.oncomplete = () => resolve(req.result);
        t.onerror = () => reject(t.error);
      }),
  );
}

export const putImage = (id: string, blob: Blob) => tx("readwrite", (s) => s.put(blob, id));
const getImage = (id: string) => tx<Blob | undefined>("readonly", (s) => s.get(id));

/** Drops blobs no note uses (after a reload nothing can undo back to them). */
export async function pruneImages(used: Set<string>) {
  try {
    const keys = await tx<IDBValidKey[]>("readonly", (s) => s.getAllKeys());
    const gone = keys.filter((k) => !used.has(String(k)));
    for (const k of gone) await tx("readwrite", (s) => s.delete(k));
  } catch {
    // No IndexedDB: nothing to prune.
  }
}

// Object URLs, one per blob for the page's life.
const urls = new Map<string, Promise<string | undefined>>();
const ready = new Map<string, string>();

function urlFor(id: string): Promise<string | undefined> {
  let p = urls.get(id);
  if (!p) {
    p = getImage(id)
      .then((b) => {
        if (!b) return undefined;
        const u = URL.createObjectURL(b);
        ready.set(id, u);
        return u;
      })
      .catch(() => undefined);
    urls.set(id, p);
  }
  return p;
}

/** The image's URL once its blob is read (undefined while loading or when missing). */
export function useImageUrl(id: string): string | undefined {
  const [url, setUrl] = useState(() => ready.get(id));
  useEffect(() => {
    if (ready.has(id)) return setUrl(ready.get(id));
    let live = true;
    void urlFor(id).then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [id]);
  return url;
}

function decode(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Not an image"));
    img.src = src;
  });
}

const encode = (c: HTMLCanvasElement, type: string) =>
  new Promise<Blob | null>((resolve) => c.toBlob(resolve, type, 0.88));

/**
 * Reads a dropped or pasted image: the blob to keep and its size in px.
 * Large ones are redrawn at most 2048 px on the long edge as WebP (JPEG
 * where WebP can't be written).
 */
export async function importImage(file: File): Promise<{ blob: Blob; w: number; h: number }> {
  const svg = file.type === "image/svg+xml" || /\.svg$/i.test(file.name);
  const src = URL.createObjectURL(file);
  try {
    const img = await decode(src);
    let w = img.naturalWidth || 400;
    let h = img.naturalHeight || 300;
    if (svg) return { blob: new Blob([file], { type: "image/svg+xml" }), w, h };
    const k = Math.min(1, MAX_EDGE / Math.max(w, h));
    if (k === 1 && file.size <= KEEP_BYTES) return { blob: file, w, h };
    w = Math.max(1, Math.round(w * k));
    h = Math.max(1, Math.round(h * k));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d")!;
    g.imageSmoothingQuality = "high";
    g.drawImage(img, 0, 0, w, h);
    let blob = await encode(c, "image/webp");
    if (!blob || blob.type !== "image/webp") blob = await encode(c, "image/jpeg");
    return { blob: blob ?? file, w, h };
  } finally {
    URL.revokeObjectURL(src);
  }
}

/** Someone else's image (a shared frame's viewer): its URL comes from them, not IndexedDB. */
export function provideImageUrl(id: string, url: string) {
  ready.set(id, url);
  urls.set(id, Promise.resolve(url));
}

/**
 * A copy of an image to send (shared frames): at most `maxEdge` px on the
 * long edge, as a WebP (else JPEG) data URL. SVGs are drawn to pixels too.
 */
export async function imageDataUrl(id: string, maxEdge = 1280): Promise<string | undefined> {
  const url = await urlFor(id);
  if (!url) return undefined;
  try {
    const img = await decode(url);
    const w0 = img.naturalWidth || 400;
    const h0 = img.naturalHeight || 300;
    const k = Math.min(1, maxEdge / Math.max(w0, h0));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w0 * k));
    c.height = Math.max(1, Math.round(h0 * k));
    const g = c.getContext("2d")!;
    g.imageSmoothingQuality = "high";
    g.drawImage(img, 0, 0, c.width, c.height);
    const webp = c.toDataURL("image/webp", 0.82);
    return webp.startsWith("data:image/webp") ? webp : c.toDataURL("image/jpeg", 0.82);
  } catch {
    return undefined;
  }
}
