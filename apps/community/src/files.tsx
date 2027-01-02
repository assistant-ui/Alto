// The files on messages, as the page has them: the ones a person picks, drops or pastes, which upload at once and wait
// over the composer until they are sent (useUploads, UploadTray), and the ones on a message (MessageFiles): pictures in
// a box that has their size before they load, everything else as a row to download. The bytes come through the
// LiveWorker (backend/src/files.ts), signed in; a file has no address of its own.
import { Cancel01Icon, Download01Icon, File01Icon } from "@hugeicons/core-free-icons";
import type { LiveWorker } from "@alto-os/sdk";
import { askAgain } from "alto-ui/ask-again";
import { Dialog, Icon, IconButton } from "alto-ui/kit";
import { formatSize } from "alto-ui/files";
import { useEffect, useRef, useState } from "react";
import { fileName, LIMITS, type Attachment } from "../shared/community";

/** A file on its way to a message of `stream`, a channel or a thread. */
export type Upload = Attachment & { stream: string; file: File; status: "uploading" | "done" | "failed"; stop: AbortController };

/** The pictures this page uploaded, shown from here on their messages rather than read back. */
const own = new Map<string, string>();
const forget = (id: string) => {
  if (own.has(id)) URL.revokeObjectURL(own.get(id)!);
  own.delete(id);
};

/** A picture's size as it is shown, or nothing for a file that isn't one a message shows. */
async function measured(id: string, file: File): Promise<{ w?: number; h?: number }> {
  if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) return {};
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
    own.set(id, url);
    return { w: img.naturalWidth, h: img.naturalHeight };
  } catch {
    URL.revokeObjectURL(url);
    return {};
  }
}

/** Sends the file, again when the connection or the host fails. */
async function send(worker: LiveWorker, u: Upload): Promise<void> {
  const query = new URLSearchParams({ name: u.name, size: String(u.size), ...(u.w && u.h ? { w: String(u.w), h: String(u.h) } : {}) });
  const body = await u.file.arrayBuffer().catch(() => Promise.reject(new Error(`${u.name} couldn't be read.`)));
  const { signal } = u.stop;
  const res = await askAgain(
    () => worker.fetch(`/files/${u.id}?${query}`, { method: "POST", body, headers: { "content-type": "application/octet-stream" }, signal }),
    signal,
    // The community's own refusal stands; the last try still on its way, or a host in trouble, may pass.
    (status) => status !== 409 && status !== 429 && (status < 500 || status === 501 || status === 507),
  ).catch((e: unknown) => {
    throw signal.aborted ? e : new Error(`${u.name} didn't upload. Check your connection, then try again.`);
  });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { message?: string }).message ?? `${u.name} didn't upload.`);
}

/** The names of `files` for a sentence: past three, two of them and how many more. */
function names(files: File[]): string {
  const all = files.map((f) => fileName(f.name));
  return new Intl.ListFormat("en").format(all.length > 3 ? [...all.slice(0, 2), `${all.length - 2} more`] : all);
}

/** The files this page has uploading or waiting to be sent, in every channel and thread. */
export function useUploads(worker: LiveWorker, discard: (id: string) => Promise<unknown>, problem: (e: unknown) => void) {
  const [uploads, setUploads] = useState<Upload[]>([]);
  // The list as it is now, not as last rendered: two drops at once count each other's files.
  const now = useRef(uploads);
  const set = (next: Upload[]) => setUploads((now.current = next));
  const change = (id: string, to: Partial<Upload>) => set(now.current.map((u) => (u.id === id ? { ...u, ...to } : u)));
  const run = async (u: Upload) => {
    change(u.id, { status: "uploading" });
    const size = u.w ? {} : await measured(u.id, u.file);
    if (u.stop.signal.aborted) return forget(u.id);
    change(u.id, size);
    await send(worker, { ...u, ...size }).then(
      () => change(u.id, { status: "done" }),
      (e: unknown) => {
        if (u.stop.signal.aborted) return;
        change(u.id, { status: "failed" });
        problem(e);
      },
    );
  };
  return {
    uploads,
    retry: run,
    /** They wait in the tray at once, so a message sent right after has to wait for them. */
    add(stream: string, files: File[]) {
      const room = Math.max(0, LIMITS.files - now.current.filter((u) => u.stream === stream).length);
      const big = files.filter((f) => f.size > LIMITS.fileBytes);
      const empty = files.filter((f) => f.size === 0);
      const fit = files.filter((f) => f.size > 0 && f.size <= LIMITS.fileBytes);
      const over = fit.slice(room);
      // One notice for all that stay out: the next would take this one's place.
      const out = [
        big.length && `${names(big)} ${big.length > 1 ? "are" : "is"} over ${LIMITS.fileBytes >> 20} MB, the most a file here may be.`,
        empty.length && `${names(empty)} ${empty.length > 1 ? "are" : "is"} empty.`,
        over.length && `A message takes at most ${LIMITS.files} files, so ${names(over)} ${over.length > 1 ? "were" : "was"} left out.`,
      ].filter(Boolean);
      if (out.length) problem(new Error(out.join(" ")));
      const added = fit.slice(0, room).map((file): Upload => ({ id: crypto.randomUUID(), stream, file, name: fileName(file.name), type: file.type, size: file.size, status: "uploading", stop: new AbortController() }));
      set([...now.current, ...added]);
      for (const u of added) void run(u);
    },
    remove(u: Upload) {
      u.stop.abort();
      set(now.current.filter((x) => x.id !== u.id));
      forget(u.id);
      void discard(u.id).catch(() => {});
    },
    /** Those on their message now: no longer waiting. */
    sent: (ids: string[]) => set(now.current.filter((u) => !ids.includes(u.id))),
    /** Those of a message that wasn't taken: they wait again. */
    back: (files: Upload[]) => files.length && set([...now.current, ...files]),
  };
}

/**
 * Files dragged over the page, which go on the next message of the stream `takes` names for where they are (left to the
 * browser, one let go would open in the app's place, and what is typed here with it). Answers that stream while they are over it.
 */
export function useFileDrop(takes: (over: Element) => string | undefined, onDrop: (stream: string, files: File[]) => void): string | undefined {
  const [dropping, setDropping] = useState<string>();
  const now = useRef({ takes, onDrop });
  now.current = { takes, onDrop };
  useEffect(() => {
    const over = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      const stream = now.current.takes(e.target as Element);
      if (!stream) e.dataTransfer.dropEffect = "none";
      setDropping(stream);
    };
    const drop = (e: DragEvent) => {
      setDropping(undefined);
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      const stream = now.current.takes(e.target as Element);
      if (stream && e.dataTransfer.files.length) now.current.onDrop(stream, [...e.dataTransfer.files]);
    };
    const leave = (e: DragEvent) => !e.relatedTarget && setDropping(undefined);
    addEventListener("dragover", over);
    addEventListener("drop", drop);
    addEventListener("dragleave", leave);
    return () => {
      removeEventListener("dragover", over);
      removeEventListener("drop", drop);
      removeEventListener("dragleave", leave);
    };
  }, []);
  return dropping;
}

/** The files the next message takes, over the composer: each with whether it is uploaded, and a way to take it off. */
export function UploadTray({ uploads, onRetry, onRemove }: { uploads: Upload[]; onRetry: (u: Upload) => void; onRemove: (u: Upload) => void }) {
  return (
    <ul className="uploads" aria-label="Files to send">
      {uploads.map((u) => (
        <li key={u.id} className="upload">
          {own.has(u.id) ? <img src={own.get(u.id)} alt="" /> : <Icon name={File01Icon} />}
          <span className="file-words">
            <span>{u.name}</span>
            {u.status === "failed" ? (
              <button type="button" className="retry" onClick={() => onRetry(u)}>
                Didn't upload. Retry
              </button>
            ) : (
              <small>{u.status === "done" ? formatSize(u.size) : "Uploading"}</small>
            )}
          </span>
          <IconButton icon={Cancel01Icon} label="Remove" size={16} onClick={() => onRemove(u)} />
        </li>
      ))}
    </ul>
  );
}

/** A file's bytes, as its type says (the community's word, never the uploader's). */
async function bytesOf(worker: LiveWorker, f: Attachment): Promise<Blob> {
  const res = await worker.fetch(`/files/${f.id}`);
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { message?: string }).message ?? `${f.name} didn't load.`);
  return new Blob([await res.arrayBuffer()], { type: f.type });
}

export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function download(worker: LiveWorker, f: Attachment): Promise<void> {
  saveBlob(await bytesOf(worker, f), f.name);
}

export function MessageFiles({ files, worker, problem }: { files: Attachment[]; worker: LiveWorker; problem: (e: unknown) => void }) {
  const isPicture = (f: Attachment) => !!f.w && !!f.h;
  const pictures = files.filter(isPicture);
  return (
    <div className="files">
      {pictures.length > 0 && (
        <div className="pictures">
          {pictures.map((f) => (
            <Picture key={f.id} f={f} worker={worker} problem={problem} />
          ))}
        </div>
      )}
      {files.filter((f) => !isPicture(f)).map((f) => (
        <FileRow key={f.id} f={f} worker={worker} problem={problem} />
      ))}
    </div>
  );
}

function FileRow({ f, worker, problem }: { f: Attachment; worker: LiveWorker; problem: (e: unknown) => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" className="file" aria-label={`Download ${f.name}, ${formatSize(f.size)}`} aria-busy={busy} onClick={() => {
      if (busy) return;
      setBusy(true);
      void download(worker, f).catch(problem).finally(() => setBusy(false));
    }}>
      <Icon name={File01Icon} />
      <span className="file-words">
        <span>{f.name}</span>
        <small>{formatSize(f.size)}</small>
      </span>
      {busy ? <span className="spin" /> : <Icon name={Download01Icon} />}
    </button>
  );
}

/** The most room a picture has in the stream. */
const BOX = { w: 360, h: 280 };

/** A picture in its own room, read once it is near the view; a press opens it larger. */
function Picture({ f, worker, problem }: { f: Attachment; worker: LiveWorker; problem: (e: unknown) => void }) {
  const [url, setUrl] = useState(own.get(f.id));
  const [failed, setFailed] = useState(false);
  const [near, setNear] = useState(false);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (url || near) return;
    const seen = new IntersectionObserver(([entry]) => entry?.isIntersecting && setNear(true), { root: box.current!.closest(".stream-scroll"), rootMargin: "600px" });
    seen.observe(box.current!);
    return () => seen.disconnect();
  }, [url, near]);
  useEffect(() => {
    if (!near || failed) return;
    let live = true;
    let made: string | undefined;
    bytesOf(worker, f).then(
      (blob) => live && setUrl((made = URL.createObjectURL(blob))),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [near, failed, f.id, worker]);
  const scale = Math.min(1, BOX.w / f.w!, BOX.h / f.h!);
  return (
    <>
      <button ref={box} type="button" className="picture" aria-label={failed ? `${f.name} didn't load. Try again` : `Open ${f.name}`} style={{ width: Math.round(f.w! * scale), aspectRatio: `${f.w} / ${f.h}` }} onClick={() => (failed ? setFailed(false) : url && setOpen(true))}>
        {failed ? <small>Didn't load. Try again</small> : url && <img src={url} alt="" onError={() => {
          // The person's own copy may have moved on their disk: the next try reads the community's.
          forget(f.id);
          setUrl(undefined);
          setFailed(true);
        }} />}
      </button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={f.name}
        width={Math.max(320, Math.min(f.w!, 1200) + 40)}
        foot={
          <button type="button" className="outline-btn" onClick={() => void download(worker, f).catch(problem)}>
            Download
          </button>
        }
      >
        <img className="picture-large" src={url} alt={f.name} width={f.w} height={f.h} />
      </Dialog>
    </>
  );
}
