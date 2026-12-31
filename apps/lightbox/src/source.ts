// Where Lightbox's scenes come from: a scene source, a URL that serves
// lightbox.json and the scene pages (and, when it takes pins, a feedback and
// a pins endpoint beside them). A file of this app is one source:
//
// - A LiveWorker a host serves for this app (nomOS's `Lightbox-nomos`): its
//   `/source` answers the URL, signed for a while. Opened from Home, or found
//   with alto.liveWorkers.list() when the app opens on a file of its own.
// - A URL kept with a file on this device: typed into the app.
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { normalizeUrl } from "./model";

export interface Source {
  name: string;
  /** The source's base URL, ending in "/". */
  url: string;
  /** For a LiveWorker's source: get a fresh URL (the old one expires). */
  refresh?: () => Promise<Source>;
  expires?: number;
}

const keyFor = (liveFile: string) => `lightbox:source:${liveFile}`;
/** Where the app's first file kept its URL before December 30, 2026, and where the page outside Alto does. */
const FIRST = keyFor("primary");

// The files the person deleted in Alto: their URLs go.
alto.onLiveFileRemoved((ids) => {
  for (const id of ids) localStorage.removeItem(keyFor(id));
});

async function fromLiveWorker(liveWorker: LiveWorker): Promise<Source> {
  const res = await liveWorker.fetch("/source");
  const body = (await res.json().catch(() => ({}))) as { name?: unknown; url?: unknown; expires?: unknown; message?: string };
  const url = typeof body.url === "string" ? normalizeUrl(body.url) : undefined;
  if (!res.ok || !url) throw new Error(body.message ?? `The host answered ${res.status} for its scenes.`);
  return {
    name: typeof body.name === "string" ? body.name.slice(0, 100) : "Scenes",
    url,
    ...(typeof body.expires === "number" && { expires: body.expires }),
    refresh: () => fromLiveWorker(liveWorker),
  };
}

const fromUrl = (url: string): Source => ({ name: new URL(url).host, url });

export interface Opened {
  source?: Source;
  /** Where the file keeps a typed URL. */
  save(url: string): void;
}

/** The source this file shows: its LiveWorker's, a URL it keeps, else the first host source there is. */
export async function openSource(): Promise<Opened> {
  // Outside Alto there is no file; a lookup that failed inside it is asked again, and a second failure shows, rather
  // than this file showing (and keeping its URL as) another's source.
  const liveFile = await alto.liveFile().catch((e: unknown) => (e instanceof CloudError && e.code === "no-shell" ? undefined : alto.liveFile()));
  const key = liveFile ? keyFor(liveFile.id) : FIRST;
  const save = (url: string) => {
    try {
      localStorage.setItem(key, url);
    } catch {
      /* private mode: this launch only */
    }
  };
  if (liveFile?.actor) return { source: await fromLiveWorker(await alto.liveWorkers.open(liveFile.actor)), save };
  let kept: string | null = null;
  try {
    kept = localStorage.getItem(key);
    if (kept === null && liveFile?.primary && (kept = localStorage.getItem(FIRST)) !== null) {
      localStorage.setItem(key, kept);
      localStorage.removeItem(FIRST);
    }
  } catch {
    /* none */
  }
  if (kept) return { source: fromUrl(kept), save };
  const liveWorkers = await alto.liveWorkers.list().catch(() => []);
  const first = liveWorkers.find((a) => a.name === "Lightbox");
  if (first) return { source: await fromLiveWorker(await alto.liveWorkers.open(first.id)), save };
  return { save };
}

export { fromUrl };
