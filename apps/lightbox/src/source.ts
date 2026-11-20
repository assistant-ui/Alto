// Where Lightbox's scenes come from: a scene source, a URL that serves
// lightbox.json and the scene pages (and, when it takes pins, a feedback and
// a pins endpoint beside them). A file of this app is one source:
//
// - An actor a host serves for this app (nomOS's `Lightbox-nomos`): its
//   `/source` answers the URL, signed for a while. Opened from Home, or found
//   with appos.actors.list() when the app opens on a file of its own.
// - A URL kept with a file on this device: typed into the app, or brought by
//   a file link (/a/<did>/<name>#d=<base64url of the URL>).
import { appos, type Actor } from "appos-client";

export interface Source {
  name: string;
  /** The source's base URL, ending in "/". */
  url: string;
  /** For an actor's source: get a fresh URL (the old one expires). */
  refresh?: () => Promise<Source>;
  expires?: number;
}

const keyFor = (grain: string | undefined) => `lightbox:source:${grain ?? "primary"}`;

/** A source URL as typed: http(s) only, ending in "/" (a lightbox.json URL means its folder). */
export function normalizeUrl(raw: string): string | undefined {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  url.hash = "";
  url.search = "";
  if (url.pathname.endsWith("/lightbox.json")) url.pathname = url.pathname.slice(0, -"lightbox.json".length);
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return url.href;
}

/** A file link's data: the source URL, base64url. */
export function decodeLaunch(data: string | undefined): string | undefined {
  if (!data) return undefined;
  try {
    return normalizeUrl(new TextDecoder().decode(Uint8Array.from(atob(data.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))));
  } catch {
    return undefined;
  }
}

async function fromActor(actor: Actor): Promise<Source> {
  const res = await actor.fetch("/source");
  const body = (await res.json().catch(() => ({}))) as { name?: unknown; url?: unknown; expires?: unknown; message?: string };
  const url = typeof body.url === "string" ? normalizeUrl(body.url) : undefined;
  if (!res.ok || !url) throw new Error(body.message ?? `The host answered ${res.status} for its scenes.`);
  return {
    name: typeof body.name === "string" ? body.name.slice(0, 100) : "Scenes",
    url,
    ...(typeof body.expires === "number" && { expires: body.expires }),
    refresh: () => fromActor(actor),
  };
}

const fromUrl = (url: string): Source => ({ name: new URL(url).host, url });

export interface Opened {
  source?: Source;
  /** Where the file keeps a typed URL. */
  save(url: string): void;
}

/** The source this file shows: its actor's, a URL it keeps, else the first host source there is. */
export async function openSource(): Promise<Opened> {
  const grain = await appos.grain().catch(() => undefined);
  const key = keyFor(grain && !grain.primary ? grain.id : undefined);
  const save = (url: string) => {
    try {
      localStorage.setItem(key, url);
    } catch {
      /* private mode: this launch only */
    }
  };
  const launched = decodeLaunch(appos.launchData());
  if (launched) {
    save(launched);
    return { source: fromUrl(launched), save };
  }
  if (grain?.actor) return { source: await fromActor(await appos.actors.open(grain.actor)), save };
  let kept: string | null = null;
  try {
    kept = localStorage.getItem(key);
  } catch {
    /* none */
  }
  if (kept) return { source: fromUrl(kept), save };
  const actors = await appos.actors.list().catch(() => []);
  const first = actors.find((a) => a.name === "Lightbox");
  if (first) return { source: await fromActor(await appos.actors.open(first.id)), save };
  return { save };
}

export { fromUrl };
