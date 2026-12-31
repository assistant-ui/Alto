import { Check, Copy, Download, Loader2, Share } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, cn } from "alto-ui";
import { errorText } from "alto-ui/error-text";
import { ErrorLine } from "alto-ui/kit/error-line";
import { type ImageMeta, type OutlineBlock, TALL_IMAGE, imageFilename, outlineFromBlocks } from "../export/share-image";
import { renderShareImage } from "../export/share-image-render";

/** A drawn image, with the choices it was drawn for. */
type Rendered = { blob: Blob; url: string; width: number; height: number; key: string };

/** The browser can put an image on the clipboard (Safari 13.1+, Chrome 76+, Firefox 127+). */
const canCopyImage = () => typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function";

/** The share sheet takes this file (iOS and Android browsers, Safari and Edge on desktop). */
const canShareFile = (file: File) => {
  try {
    return typeof navigator.share === "function" && !!navigator.canShare?.({ files: [file] });
  } catch {
    return false;
  }
};

/**
 * Exports the session's notes as a PNG to send to the people on the call: a preview, a few choices of what goes in,
 * and Share (where the browser has a share sheet for files), Copy image and Download. `points`, when given, are the
 * points selected in the timeline, which the image can keep to. Mounted only while open, so each export starts from
 * the default choices.
 */
export function ExportImageDialog({
  onClose,
  meta,
  blocks,
  points,
}: {
  onClose: () => void;
  meta: ImageMeta;
  blocks: readonly OutlineBlock[];
  points?: ReadonlySet<string>;
}) {
  const [times, setTimes] = useState(true);
  const [summaries, setSummaries] = useState(true);
  const [dropped, setDropped] = useState(false);
  const [onlySelected, setOnlySelected] = useState(true);
  /** The top-level subjects to keep; null keeps them all. */
  const [sections, setSections] = useState<ReadonlySet<string> | null>(null);
  const [rendered, setRendered] = useState<Rendered | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<"copied" | "shared" | null>(null);

  const usePoints = !!points?.size && onlySelected;
  const allSections = useMemo(() => outlineFromBlocks(blocks, { includeDropped: true }), [blocks]);
  const outline = useMemo(
    () => outlineFromBlocks(blocks, { includeDropped: dropped, summaries, ...(sections ? { sections } : {}), ...(usePoints ? { points } : {}) }),
    [blocks, dropped, summaries, sections, usePoints, points],
  );
  // Compared by content: while recording, every snapshot brings new arrays with the same notes.
  const outlineKey = JSON.stringify(outline);
  const metaKey = `${meta.title}|${meta.createdAt}|${meta.lengthS}`;
  const renderKey = `${outlineKey}|${times}|${metaKey}`;

  // The image showing is replaced, and its URL revoked, only once the next one is drawn.
  const shown = useRef<string | null>(null);
  const show = (next: Rendered | null) => {
    if (shown.current) URL.revokeObjectURL(shown.current);
    shown.current = next?.url ?? null;
    setRendered(next);
  };
  useEffect(() => () => void (shown.current && URL.revokeObjectURL(shown.current)), []);
  useEffect(() => {
    setError(null);
    if (outline.length === 0) return show(null);
    let cancelled = false;
    renderShareImage(meta, outline, { times }).then(
      ({ blob, width, height }) => !cancelled && show({ blob, url: URL.createObjectURL(blob), width, height, key: renderKey }),
      (e: unknown) => !cancelled && setError(errorText(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [renderKey]);

  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(null), 1800);
    return () => clearTimeout(timer);
  }, [done]);

  const filename = imageFilename(meta.title);
  // The preview keeps the last image while the next draws; Share, Copy and Download only take one of the current choices.
  const current = rendered?.key === renderKey ? rendered : null;
  const file = useMemo(() => (current ? new File([current.blob], filename, { type: "image/png" }) : null), [current, filename]);
  const tall = (rendered?.height ?? 0) > TALL_IMAGE;
  const [pickSections, setPickSections] = useState(false);
  const showSections = (pickSections || tall) && allSections.length > 1;

  // Each runs straight from the click with the image already drawn: Safari only allows sharing and writing the
  // clipboard during the gesture.
  const share = () => {
    if (!file) return;
    navigator.share({ files: [file], title: meta.title }).then(
      () => setDone("shared"),
      (e: unknown) => {
        if (!(e instanceof DOMException && e.name === "AbortError")) setError("Sharing didn't work. Download the image instead.");
      },
    );
  };
  const copy = () => {
    if (!current) return;
    navigator.clipboard.write([new ClipboardItem({ "image/png": current.blob })]).then(
      () => setDone("copied"),
      () => setError("The browser didn't allow copying the image. Download it instead."),
    );
  };
  const download = () => {
    if (!current) return;
    const a = document.createElement("a");
    a.href = current.url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
  };
  const toggleSection = (id: string) => {
    // Once a section is unchecked the list stays, even if the image is no longer tall.
    setPickSections(true);
    const next = new Set(sections ?? allSections.map((s) => s.id));
    if (!next.delete(id)) next.add(id);
    setSections(next.size === allSections.length ? null : next);
  };

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 p-0 sm:max-w-2xl">
        <DialogHeader className="border-b px-5 py-4 pr-12 text-left">
          <DialogTitle>Export as image</DialogTitle>
          <DialogDescription>A picture of these notes to send to the people on the call.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div className="relative flex max-h-[45dvh] justify-center overflow-y-auto rounded-lg border bg-muted/40 p-3">
            {outline.length === 0 ? (
              <p className="py-12 text-sm text-muted-foreground">No points or summaries to show with these choices.</p>
            ) : rendered ? (
              <img
                src={rendered.url}
                alt={`The notes of ${meta.title}`}
                width={rendered.width}
                height={rendered.height}
                className="h-auto w-full max-w-md rounded-sm shadow-sm ring-1 ring-black/5"
              />
            ) : (
              <Loader2 className="my-12 size-5 animate-spin text-muted-foreground" aria-label="Drawing the image" />
            )}
          </div>
          {tall && (
            <p className="text-sm text-muted-foreground">
              This one is long ({rendered!.height.toLocaleString()} px). It still exports as one image, but you can keep it to some
              sections below so it reads well in a chat.
            </p>
          )}
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
            {!!points?.size && <Toggle label={`Only the ${points.size} selected points`} checked={onlySelected} onChange={setOnlySelected} />}
            <Toggle label="Times" checked={times} onChange={setTimes} />
            <Toggle label="Summaries" checked={summaries} onChange={setSummaries} />
            <Toggle label="Dropped ideas" checked={dropped} onChange={setDropped} />
            {allSections.length > 1 && !tall && (
              <button type="button" className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline" onClick={() => {
                  // Going back to all sections drops the choice made.
                  if (pickSections) setSections(null);
                  setPickSections(!pickSections);
                }}>
                {pickSections ? "All sections" : "Choose sections…"}
              </button>
            )}
          </div>
          {showSections && (
            <fieldset className="space-y-1.5 rounded-lg border px-3 py-2.5">
              <legend className="px-1 text-xs font-medium text-muted-foreground">Sections</legend>
              {allSections.map((section) => (
                <Toggle key={section.id} label={section.title} checked={!sections || sections.has(section.id)} onChange={() => toggleSection(section.id)} />
              ))}
            </fieldset>
          )}
          {error && (
            <ErrorLine className="text-sm">
              {error}
            </ErrorLine>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t px-5 py-3">
          {file && canShareFile(file) && (
            <Button variant="outline" onClick={share}>
              {done === "shared" ? <Check /> : <Share />} Share…
            </Button>
          )}
          {canCopyImage() && (
            <Button variant="outline" onClick={copy} disabled={!current}>
              {done === "copied" ? <Check /> : <Copy />} {done === "copied" ? "Copied" : "Copy image"}
            </Button>
          )}
          <Button onClick={download} disabled={!current}>
            <Download /> Download
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className={cn("flex cursor-pointer items-center gap-2", !checked && "text-muted-foreground")}>
      <input type="checkbox" className="size-4 accent-primary" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="truncate">{label}</span>
    </label>
  );
}
