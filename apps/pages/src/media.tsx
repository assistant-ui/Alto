// The pictures, videos, sounds and other files on a page (a media block, ../shared/doc.ts). A block says what its file is;
// the bytes are the page's (backend/src/media.ts), read once a block that shows them comes near the window. One this
// person puts on the page shows at once, from here, while it uploads.
import { Download01Icon, PauseIcon, PlayIcon, VolumeHighIcon, VolumeOffIcon } from "@hugeicons/core-free-icons";
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { askAgain } from "alto-ui/ask-again";
import { errorText } from "alto-ui/error-text";
import { fileIcon } from "alto-ui/file-icon";
import { kindOf } from "alto-ui/file-kinds";
import { formatSize } from "alto-ui/files";
import { Icon, IconButton, Skeleton } from "alto-ui/kit";
import { clock, MediaTrack, usePlayer, useWave } from "alto-ui/kit/media-track";
import { ownKept } from "alto-ui/own-kept";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { MEDIA, mediaText, type Media } from "../shared/doc";
import { mediaIn } from "./clip";
import "./media.css";

/** What the browser's dialog offers for each row of the "/" menu that puts a file here. */
export const TAKES = { image: "image/*", video: "video/*", audio: "audio/*", file: "" } as const;

/** Whether a file is shown as a picture. */
export const isPicture = ({ type, w }: Media) => (type.startsWith("image/") && !!w) || /^image\/(png|jpeg|gif|webp)$/.test(type);

/** A file as this page has it. `share`: how much of it is uploaded, until all of it is. `coming`: it is read from the page it was copied in. `problem`: why it isn't here, or not in the page's file. */
type Held = { url?: string; blob?: Blob; share?: number; coming?: true; problem?: string };
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** Files read from another page at once: each comes whole into memory. */
const AT_ONCE = 3;
/** How long one that doesn't answer keeps the next one waiting. */
const STALLED_MS = 60_000;

/**
 * Files copied on a page, as this device keeps them for the person: which page (its LiveWorker), which files, and when.
 * COPY is a copy's, under an id that goes on the clipboard: any site can write a clipboard, so where a file is read from
 * is only ever taken from here. BRING is a pasted file's until it is uploaded, under the page it was pasted in and its id
 * there: everybody on that page can read the id, and put it in another page.
 */
type Note = { page: string; files: Media[]; at: number };
const [COPY, BRING] = ["copy:", "bring:"];
const own = ownKept({ left() {}, known() {} });
const noted = (key: string): Note | undefined => {
  const note = own.kept<Note>(key);
  return note && Date.now() - note.at < 60 * 60_000 ? note : undefined;
};
/** Notes files as they are copied on `page`, its LiveWorker's id, by their media blocks' texts. The note's id. */
export function noteFiles(page: string, texts: string[]): string {
  for (const kind of [COPY, BRING]) for (const id of own.keys(kind)) if (!noted(kind + id)) own.keep(kind + id, undefined);
  const id = crypto.randomUUID();
  own.keep(COPY + id, { page, files: texts.flatMap((text) => mediaIn(text) ?? []), at: Date.now() } satisfies Note, "now");
  return id;
}

/** The files of the page behind `worker`, to and from it. */
export class PageFiles {
  readonly #worker: LiveWorker;
  readonly #held = new Map<string, Held>();
  /** The reads under way: whoever asks meanwhile waits for the same one. */
  readonly #reading = new Map<string, Promise<Blob>>();
  readonly #hear = new Set<() => void>();
  /** The files pasted from another page that aren't in this page's file yet. */
  readonly #coming = new Set<string>();
  /** Whether the person may put files here, as last heard. */
  canEdit = false;
  /** Whether a block shows a file now. A pasted one that none does, as after Undo, isn't read until one does again. */
  shows = (_id: string): boolean => false;
  /** The pasted files whose turn to be read is still to come, and how many have theirs. */
  readonly #waiting = new Map<string, () => void>();
  #busy = 0;

  constructor(worker: LiveWorker) {
    this.#worker = worker;
  }
  subscribe = (fn: () => void) => (this.#hear.add(fn), () => void this.#hear.delete(fn));
  get = (id: string): Held | undefined => this.#held.get(id);
  #key = (id: string) => `${BRING}${this.#worker.id} ${id}`;
  /** Where a pasted file is read from. Asked before that page is opened, before its file is asked for and once that is read: throws once the hour is over, the person has signed out, or may not edit here. */
  #from(id: string): Note {
    if (!this.canEdit) throw new Error("You can't edit this page any more, so the file didn't come.");
    const note = noted(this.#key(id));
    if (!note) throw new Error("The file stays in the page it was copied from. Copy it there again to bring it along.");
    return note;
  }
  /** Lets the next pasted files be read, as one is done or what the page shows has changed. */
  next() {
    for (const [id, go] of this.#waiting) {
      if (this.#busy === AT_ONCE) return;
      if (!this.shows(id)) continue;
      this.#waiting.delete(id);
      this.#busy++;
      go();
    }
  }
  /** Waits for a pasted file's turn to be read. Returns what ends it. */
  async #turn(id: string): Promise<() => void> {
    await new Promise<void>((go) => {
      this.#waiting.set(id, go);
      this.next();
    });
    let on = true;
    const done = () => {
      if (!on) return;
      on = false;
      this.#busy--;
      this.next();
    };
    setTimeout(done, STALLED_MS);
    return done;
  }
  #set(id: string, to: Held) {
    this.#held.set(id, to);
    for (const fn of this.#hear) fn();
  }

  /** A file of the person's as it will be on the page. It uploads from now on (send). */
  async take(file: File): Promise<Media> {
    const media = this.hold(file);
    const size = await sides(media.type, this.get(media.id)!.url!);
    void this.send(media.id);
    return { ...media, ...size };
  }
  /** The same at once, not sent yet, and without how large it is. */
  hold(file: File): Media {
    if (!file.size) throw new Error(`${file.name} is empty.`);
    if (file.size > MEDIA.bytes) throw new Error(`${file.name} is ${formatSize(file.size)}. A file on a page is at most ${MEDIA.bytes >> 20} MB.`);
    const type = file.type.split(";")[0]!.trim() || "application/octet-stream";
    const media: Media = { id: crypto.randomUUID(), name: file.name.replace(/\s+/g, " ").slice(-200) || "File", type, size: file.size };
    this.#set(media.id, { url: URL.createObjectURL(file), blob: file, share: 0 });
    return media;
  }

  /** Others may get the block before the first part arrives. Tell them to wait. */
  #announce(id: string, repeat = () => true) {
    const controller = new AbortController();
    const tell = () => this.#worker.fetch(`/media/${id}?coming`, { method: "PUT" });
    void askAgain(tell, controller.signal).catch(() => {});
    const telling = setInterval(() => repeat() && void tell().catch(() => {}), 30_000);
    return () => {
      controller.abort();
      clearInterval(telling);
    };
  }

  /** Uploads a file that is here, again after it failed. */
  async send(id: string): Promise<void> {
    const { blob, url } = this.#held.get(id)!;
    this.#set(id, { url, blob, share: 0 });
    const stop = this.#announce(id);
    try {
      await upload(this.#worker, id, blob!, (share) => (stop(), this.#set(id, { url, blob, share })));
      this.#set(id, { url, blob });
      this.#coming.delete(id);
      own.keep(this.#key(id), undefined);
    } catch (e) {
      this.#set(id, { url, blob, problem: errorText(e) });
    } finally {
      stop();
    }
  }

  /** A file's bytes: here, on their way, or read from the page now, again after that failed. Rejects with why there are none, which `get` says too. One here that didn't upload is sent again. */
  read(media: Media): Promise<Blob> {
    const held = this.#held.get(media.id);
    if (held?.blob) {
      if (held.problem) void this.send(media.id);
      return Promise.resolve(held.blob);
    }
    if (held?.coming) return Promise.reject(new Error("This file is still coming from the other page."));
    let reading = this.#reading.get(media.id);
    if (!reading) this.#reading.set(media.id, (reading = this.#load(media).finally(() => this.#reading.delete(media.id))));
    return reading;
  }
  /** The pictures among these files, read a few at a time. Answers those that couldn't be. */
  async pictures(files: Media[]): Promise<Media[]> {
    const missing: Media[] = [];
    const waiting = [...new Map(files.filter(isPicture).map((m) => [m.id, m])).values()];
    const next = async () => {
      for (let m; (m = waiting.shift()); ) await this.read(m).catch(() => missing.push(m!));
    };
    await Promise.all(Array.from({ length: AT_ONCE }, next));
    return missing;
  }
  /** As the person presses Try again: only that, and the paste, read from the page a file was copied on. */
  again(media: Media): Promise<Blob> {
    return this.#held.get(media.id)?.blob || !this.canEdit || !noted(this.#key(media.id)) ? this.read(media) : this.#load(media, true);
  }
  async #load(media: Media, coming?: true): Promise<Blob> {
    if (coming) this.#coming.add(media.id);
    this.#set(media.id, { coming });
    // After Undo, wait to repeat the announcement until a block shows the file again.
    const stop = coming && this.#announce(media.id, () => this.shows(media.id));
    let done: (() => void) | undefined;
    try {
      for (let tries = 0; ; tries++) {
        if (coming) done = await this.#turn(media.id);
        const note = coming && this.#from(media.id);
        const worker = note ? await other(note.page) : this.#worker;
        if (note) this.#from(media.id);
        const res = await worker?.fetch(`/media/${note ? note.files[0]!.id : media.id}`).catch(() => undefined);
        const bytes = res?.ok ? await res.arrayBuffer().catch(() => undefined) : undefined;
        done?.();
        if (note) this.#from(media.id);
        if (bytes) {
          const blob = new Blob([bytes], { type: media.type });
          this.#set(media.id, { blob, url: URL.createObjectURL(blob) });
          if (note) void this.send(media.id);
          return blob;
        }
        const said = (await res?.json().catch(() => undefined)) as { error?: string; message?: string } | undefined;
        // Somebody is putting it here now: its block comes a moment before its first bytes do.
        if (said?.error !== "arriving" && tries >= 3) throw new Error(note && res?.status === 404 ? "The page this was copied from doesn't have the file any more." : (said?.message ?? "This file didn't load."));
        await wait(3000);
      }
    } catch (e) {
      done?.();
      this.#set(media.id, { problem: errorText(e) });
      throw e;
    } finally {
      stop?.();
    }
  }

  /**
   * Files as they are pasted here, by their media blocks' texts: the texts to put. One that the note `id` has of another
   * page is a file of its own here, one for all its blocks, read there as the person and then uploaded. Any other stays as it is, and `say` hears
   * of those this page doesn't have.
   */
  bring(texts: string[], id: string, say: (e: Error) => void): string[] {
    const note = noted(COPY + id);
    const rest: Media[] = [];
    const made = new Map<string, Media>();
    const put = texts.map((text) => {
      const media = mediaIn(text);
      const from = note?.files.find((file) => file.id === media?.id);
      if (!from && media && !this.#held.get(media.id)?.blob) rest.push(media);
      if (!from || note!.page === this.#worker.id) return text;
      let here = made.get(from.id);
      if (!here) {
        made.set(from.id, (here = { ...from, id: crypto.randomUUID() }));
        own.keep(this.#key(here.id), { ...note!, files: [from] } satisfies Note);
        void this.#load(here, true).catch(() => {});
      }
      return mediaText(here);
    });
    void Promise.all(
      rest.map(async ({ id }) => {
        const res = await this.#worker.fetch(`/media/${id}`).catch(() => undefined);
        void res?.body?.cancel();
        return res?.status === 404;
      }),
    ).then((missing) => {
      const left = rest.filter((_, i) => missing[i]);
      if (left.length === 1) say(new Error(`${left[0]!.name} stays in the page it was copied from. Copy it there again to bring it along.`));
      else if (left.length) say(new Error(`${left.length} files stay in the page they were copied from. Copy them there again to bring them along.`));
    });
    return put;
  }

  /** The bytes of these files, put in another page's file: a copy of this one's. Answers those that couldn't be, one still on its way here from another page too. */
  async copyTo(other: LiveWorker, files: Media[]): Promise<Media[]> {
    const missing: Media[] = [];
    for (const media of new Map(files.map((m) => [m.id, m])).values()) {
      try {
        if (this.#coming.has(media.id)) throw new Error("It isn't in this page's file yet.");
        await upload(other, media.id, await this.read(media));
      } catch {
        missing.push(media);
      }
    }
    return missing;
  }
}

/** Another page of the person's. Nothing while it doesn't answer; rejects where it says no. */
async function other(page: string): Promise<LiveWorker | undefined> {
  try {
    return await alto.liveWorkers.open(page);
  } catch (e) {
    if (e instanceof CloudError && (e.status === 403 || e.status === 404)) throw new Error("The page this was copied from can't be reached. It may be gone, or closed to you.");
    return undefined;
  }
}

/** A file's bytes, part after part, each again when it doesn't get through. */
async function upload(worker: LiveWorker, id: string, blob: Blob, onShare: (share: number) => void = () => {}): Promise<void> {
  for (let at = 0; at < blob.size; at += MEDIA.part) {
    const body = await blob.slice(at, at + MEDIA.part).arrayBuffer();
    const res = await askAgain(() => worker.fetch(`/media/${id}?size=${blob.size}&at=${at}`, { method: "PUT", body, headers: { "content-type": "application/octet-stream" } })).catch(() => undefined);
    if (!res?.ok) {
      const said = (await res?.json().catch(() => undefined)) as { message?: string } | undefined;
      throw new Error(said?.message ?? "It didn't upload. Check your connection.");
    }
    onShare(Math.min(1, (at + MEDIA.part) / blob.size));
  }
}

/** How large a picture or a video is, or nothing for what this browser shows as neither. */
async function sides(type: string, url: string): Promise<{ w?: number; h?: number }> {
  if (type.startsWith("image/")) {
    const img = new Image();
    img.src = url;
    return img.decode().then(() => ({ w: img.naturalWidth || 1, h: img.naturalHeight || 1 }), () => ({}));
  }
  if (!type.startsWith("video/")) return {};
  const video = document.createElement("video");
  return new Promise((done) => {
    video.onloadedmetadata = () => done(video.videoWidth ? { w: video.videoWidth, h: video.videoHeight } : {});
    video.onerror = () => done({});
    video.src = url;
  });
}

/**
 * How large a picture is, at once: from the head of a PNG, JPEG, GIF or WebP, on its side where its EXIF says so. Nothing
 * for bytes that don't say. A WebP's EXIF isn't read, as Chromium doesn't turn one.
 */
export function sidesIn(bytes: Uint8Array): { w?: number; h?: number } {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const word = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  let [w, h, exif] = [0, 0, 0];
  try {
    if (word(0) === "GIF8") [w, h] = [v.getUint16(6, true), v.getUint16(8, true)];
    else if (word(8) === "WEBP") {
      const kind = word(12);
      if (kind === "VP8X") [w, h] = [(v.getUint32(24, true) & 0xffffff) + 1, (v.getUint32(26, true) >>> 8) + 1];
      else if (kind === "VP8L") [w, h] = [(v.getUint32(21, true) & 0x3fff) + 1, ((v.getUint32(21, true) >>> 14) & 0x3fff) + 1];
      else [w, h] = [v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff];
    } else if (word(1) === "PNG\r") {
      [w, h] = [v.getUint32(16), v.getUint32(20)];
      for (let at = 8; at < v.byteLength && !exif; at += 12 + v.getUint32(at)) if (word(at + 4) === "eXIf") exif = at + 8;
    } else if (v.getUint16(0) === 0xffd8) {
      for (let at = 2; !w; at += 2 + v.getUint16(at + 2)) {
        if (word(at + 4) === "Exif") exif = at + 10;
        // The frame's own part: C0 to CF, but for C4, C8 and CC.
        if (/^\xff[\xc0-\xc3\xc5-\xc7\xc9-\xcb\xcd-\xcf]/.test(word(at))) [h, w] = [v.getUint16(at + 5), v.getUint16(at + 7)];
        else if (bytes[at] !== 0xff) return {};
      }
    }
  } catch {
    // It ends too soon: what was read by then stands.
  }
  return w && h ? (exif && turned(v, exif) ? { w: h, h: w } : { w, h }) : {};
}

/** Whether EXIF, from `at` on, says that a picture lies on its side (an orientation of 5 to 8). */
function turned(v: DataView, at: number): boolean {
  try {
    const little = v.getUint16(at) === 0x4949;
    const list = at + v.getUint32(at + 4, little);
    for (let i = 0; i < v.getUint16(list, little); i++) if (v.getUint16(list + 2 + 12 * i, little) === 0x0112) return v.getUint16(list + 10 + 12 * i, little) > 4;
  } catch {
    // Its list ends too soon.
  }
  return false;
}

/** None on a page whose file can't be reached (main.tsx KeptPage): a block there says what its file is, and that it isn't here. */
export const Files = createContext<PageFiles | undefined>(undefined);
const unheard = () => () => {};

/** A media block, drawn over its row: a picture, a video or a sound that plays, and any other file as a row to download. */
export function MediaBlock({ id, text, canEdit, place, onProblem }: { id: string; text: string; canEdit: boolean; place: () => void; onProblem: (text: string) => void }) {
  const files = useContext(Files);
  const media = mediaIn(text);
  const held = useSyncExternalStore(files?.subscribe ?? unheard, () => media && files?.get(media.id));
  const box = useRef<HTMLDivElement>(null);
  /** What it is turned out not to play here. */
  const [plain, setPlain] = useState(false);
  const family = media?.type.split("/")[0];
  /** How large a picture is whose block doesn't say, once it is drawn. */
  const [drawn, setDrawn] = useState<{ w: number; h: number }>();
  const { w, h } = media?.w ? media : (drawn ?? {});
  // Why it didn't load is said on the block (held).
  const show = () => void files!.read(media!).catch(() => {});
  const kind = plain || !media ? "file" : family === "audio" ? "audio" : isPicture(media) || (family === "video" && media.w) ? family : "file";
  useLayoutEffect(place, [kind, w, h, held]);
  // A file that is only a row is read as it is downloaded.
  useEffect(() => {
    if (!media || !files || kind === "file" || files.get(media.id)) return;
    const near = new IntersectionObserver(([seen]) => seen!.isIntersecting && (near.disconnect(), show()), { rootMargin: "600px" });
    near.observe(box.current!);
    return () => near.disconnect();
  }, [media?.id, kind]);

  const save = async () => {
    if (!media) return;
    const blob = held?.blob ?? (await files!.read(media).catch((e: unknown) => onProblem(errorText(e))));
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    Object.assign(document.createElement("a"), { href: url, download: media.name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const saving = files && <IconButton icon={Download01Icon} label="Download" side="top" onClick={() => void save()} />;
  /** How its upload goes, or why it isn't here, with a way to try again. */
  const state = !files ? (
    media && <span className="media-state">Not kept on this device</span>
  ) : held?.problem ? (
    <span className="media-state is-problem" role="alert">
      <span>{held.problem}</span>
      {media && (canEdit || !held.blob) && (
        <button type="button" className="muted-btn" onClick={() => void files.again(media).catch(() => {})}>
          Try again
        </button>
      )}
    </span>
  ) : held?.coming ? (
    <span className="media-state">Coming from the other page</span>
  ) : held?.share !== undefined ? (
    <span className="media-state">Uploading {Math.round(held.share * 100)}%</span>
  ) : null;

  return (
    <div ref={box} className="drawn-media" data-for={id} data-kind="media">
      {(kind === "image" || kind === "video") && media ? (
        <figure className="media-frame" style={w ? { aspectRatio: `${w} / ${h}`, maxWidth: `min(100%, ${w}px, ${w / h!} * var(--tall))` } : { height: 160 }}>
          {held?.url ? (
            kind === "image" ? (
              <img src={held.url} alt={media.name} draggable={false} onLoad={(e) => setDrawn({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} onError={() => setPlain(true)} />
            ) : (
              <Video src={held.url} name={media.name} onFail={() => setPlain(true)} />
            )
          ) : (
            files && !held?.problem && (
              <>
                <Skeleton width="100%" height="100%" radius={0} />
                <p className="media-unread">{media.name}{kind === "image" && " wasn't loaded yet. Print the page again to have it here."}</p>
              </>
            )
          )}
          {saving && <div className="pill media-save">{saving}</div>}
          {state}
        </figure>
      ) : (
        <div className="media-row">
          {kind === "audio" && held?.url ? (
            <Sound src={held.url} blob={held.blob} name={media!.name} onFail={() => setPlain(true)} />
          ) : (
            <>
              <span className="media-icon" aria-hidden>
                <Icon name={fileIcon({ did: "preview", ext: "preview" }, media?.name)} size={20} />
              </span>
              <span className="media-words">
                <span>{media?.name ?? "This file can't be read"}</span>
                {media && <small>{kindOf(media.name, media.type) === "audio" && !held?.problem ? "Audio" : formatSize(media.size)}</small>}
              </span>
            </>
          )}
          {state}
          {media && saving}
        </div>
      )}
    </div>
  );
}

function Video({ src, name, onFail }: { src: string; name: string; onFail: () => void }) {
  const { playing, at, length, toggle, seek, element } = usePlayer<HTMLVideoElement>();
  const [muted, setMuted] = useState(false);
  return (
    <>
      <video {...element} src={src} playsInline muted={muted} aria-label={name} onClick={toggle} onError={onFail} />
      {length > 0 && (
        <div className="pill media-bar" role="toolbar" aria-label="Player" data-still={!playing || undefined}>
          <IconButton swap icon={playing ? PauseIcon : PlayIcon} label={playing ? "Pause" : "Play"} side="top" onClick={toggle} />
          <MediaTrack at={at} length={length} onSeek={seek} />
          <span className="media-time">
            {clock(at)} / {clock(length)}
          </span>
          <IconButton swap icon={muted ? VolumeOffIcon : VolumeHighIcon} label={muted ? "Unmute" : "Mute"} side="top" onClick={() => setMuted(!muted)} />
        </div>
      )}
    </>
  );
}

function Sound({ src, blob, name, onFail }: { src: string; blob?: Blob; name: string; onFail: () => void }) {
  const { playing, at, length, toggle, seek, element } = usePlayer<HTMLAudioElement>();
  const wave = useWave(blob);
  return (
    <>
      <audio {...element} src={src} onError={onFail} />
      <IconButton swap icon={playing ? PauseIcon : PlayIcon} label={playing ? "Pause" : "Play"} side="top" className="media-play" onClick={toggle} />
      <span className="media-words">
        <span>{name}</span>
        <MediaTrack wave={wave} at={at} length={length} onSeek={seek} />
      </span>
      <span className="media-time">{clock(playing || at ? at : length)}</span>
    </>
  );
}
