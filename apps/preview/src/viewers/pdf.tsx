// PDFs, drawn by PDF.js (Mozilla's, which the browser's own viewer can't stand in for: a sandboxed frame has none).
// Only the parts of the file that the pages in sight need are fetched, so a long one opens at once. Its words can be
// selected and found, and its links work.
import "./pdf.css";
import "pdfjs-dist/web/pdf_viewer.css";
import { ArrowDown01Icon, ArrowUp01Icon, FitToScreenIcon, Search01Icon } from "@hugeicons/core-free-icons";
import { alto } from "@alto-os/sdk";
import { errorText } from "alto-ui/error-text";
import { commitFirst, composing, escapes, shortcutKey } from "alto-ui/keys";
import { Icon, IconButton, Pop } from "alto-ui/kit";
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { EventBus, FindState, PDFFindController, PDFLinkService, PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Tools, useKeys, Zoom, zoomBy, type ViewerProps } from "../viewer";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

// What some PDFs lean on (fonts they name but don't carry, tables for East Asian text, decoders for scans), from the
// app's own files, each fetched when a PDF needs it.
const DATA = import.meta.glob<string>("../../../../node_modules/pdfjs-dist/{cmaps,standard_fonts,wasm}/*.{bcmap,pfb,ttf,wasm}", { query: "?url&no-inline", import: "default" });
const BY_NAME = new Map(Object.entries(DATA).map(([path, url]) => [path.slice(path.lastIndexOf("/") + 1), url]));

class BundledData {
  async fetch({ filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    const url = BY_NAME.get(filename);
    if (!url) throw new Error(`No ${filename} in the bundle.`);
    return new Uint8Array(await (await fetch(await url())).arrayBuffer());
  }
}

/** Where a PDF is read, for its next page in this tab: the page, and the point on it that is at the top left. No pixels, which are another place at another size. */
type Place = { page: number; left: number; top: number };
const PLACE = "pdf-place:";
function placeIn(id: string): Place | undefined {
  try {
    const kept = JSON.parse(sessionStorage.getItem(PLACE + id) ?? "null") as Partial<Place> | null;
    return Number.isInteger(kept?.page) && Number.isFinite(kept?.left) && Number.isFinite(kept?.top) ? (kept as Place) : undefined;
  } catch {
    return undefined;
  }
}
function keepPlace(id: string, place: Place) {
  try {
    sessionStorage.setItem(PLACE + id, JSON.stringify(place));
  } catch {
    // Storage blocked: it opens at its top.
  }
}

type Shown = { viewer: PDFViewer; bus: EventBus; links: PDFLinkService };
type Found = { current: number; total: number };

export default function Pdf({ reader, name, onReady, onFail, say }: ViewerProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const shown = useRef<Shown>(undefined);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(0);
  const [scale, setScale] = useState(1);
  const [fit, setFit] = useState(true);
  const fitting = useRef(true);
  fitting.current = fit;
  const [found, setFound] = useState<Found>();
  const [locked, setLocked] = useState<{ wrong: boolean; open: (password: string) => void }>();
  const tell = useRef({ onReady, onFail });
  tell.current = { onReady, onFail };

  useEffect(() => {
    let here = true;
    const container = scroller.current!;
    const bus = new EventBus();
    const links = new PDFLinkService({ eventBus: bus });
    const finder = new PDFFindController({ eventBus: bus, linkService: links });
    const viewer = new PDFViewer({ container, viewer: container.firstElementChild as HTMLDivElement, eventBus: bus, linkService: links, findController: finder, annotationMode: pdfjs.AnnotationMode.ENABLE, removePageBorders: true });
    links.setViewer(viewer);
    shown.current = { viewer, bus, links };
    let there = false;
    bus.on("pagesinit", async () => {
      const was = placeIn(reader.original.id);
      viewer.currentScaleValue = "auto";
      // A page has the first one's size until it is loaded, and the point is counted from its foot. Those beside it are drawn with it.
      if (was) await Promise.all([was.page - 1, was.page, was.page + 1].map(sized)).catch(() => {});
      if (!here) return;
      if (was) viewer.scrollPageIntoView({ pageNumber: was.page, destArray: [null, { name: "XYZ" }, was.left, was.top, null] });
      there = true;
      tell.current.onReady();
    });
    const sized = async (n: number) => {
      const view = viewer.getPageView(n - 1);
      if (view && !view.pdfPage) view.setPdfPage(await viewer.pdfDocument!.getPage(n));
    };
    bus.on("pagechanging", (e: { pageNumber: number }) => setPage(e.pageNumber));
    bus.on("updateviewarea", ({ location }: { location: { pageNumber: number; left: number; top: number } }) => there && keepPlace(reader.original.id, { page: location.pageNumber, left: location.left, top: location.top }));
    bus.on("scalechanging", (e: { scale: number }) => setScale(e.scale));
    // PDF.js counts 0 while it still searches: only its verdict says there is none.
    bus.on("updatefindmatchescount", (e: { matchesCount: Found }) => e.matchesCount.total && setFound(e.matchesCount));
    bus.on("updatefindcontrolstate", (e: { state: number; matchesCount: Found }) => {
      if (e.state !== FindState.PENDING && (e.matchesCount.total || e.state === FindState.NOT_FOUND)) setFound(e.matchesCount);
    });
    const sizes = new ResizeObserver(() => {
      if (viewer.pagesCount && fitting.current) viewer.currentScaleValue = "auto";
    });
    sizes.observe(container);

    const transport = new (class extends pdfjs.PDFDataRangeTransport {
      requestDataRange(from: number, to: number) {
        reader.range(from, to).then(
          (bytes) => here && this.onDataRange(from, bytes),
          (e: unknown) => here && tell.current.onFail(errorText(e)),
        );
      }
    })(reader.original.size, null);
    const task = pdfjs.getDocument({ range: transport, disableStream: true, disableAutoFetch: true, rangeChunkSize: 256 * 1024, useWorkerFetch: false, BinaryDataFactory: BundledData, cMapUrl: "/", standardFontDataUrl: "/", wasmUrl: "/" });
    task.onPassword = (open: (password: string) => void, reason: number) => {
      if (!here) return;
      setLocked({ wrong: reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD, open });
      tell.current.onReady();
    };
    task.promise.then(
      (doc) => {
        if (!here) return;
        setLocked(undefined);
        setPages(doc.numPages);
        links.setDocument(doc);
        viewer.setDocument(doc);
      },
      (e: unknown) => {
        if (!here) return;
        if (e instanceof pdfjs.InvalidPDFException) tell.current.onFail("This PDF is damaged.", "none");
        else tell.current.onFail("This PDF can't be shown.");
      },
    );
    return () => {
      here = false;
      sizes.disconnect();
      viewer.cleanup();
      void task.destroy();
    };
  }, [reader]);

  const go = (to: number) => shown.current && (shown.current.viewer.currentPageNumber = Math.min(pages, Math.max(1, to)));
  const zoom = (to: number) => {
    if (!shown.current) return;
    setFit(false);
    shown.current.viewer.currentScale = to;
  };
  const fitPage = () => {
    if (!shown.current) return;
    setFit(true);
    shown.current.viewer.currentScaleValue = "auto";
  };
  const query = useRef("");
  const find = (text: string, again?: "next" | "previous") => {
    query.current = text;
    // Another search: the last one's count isn't this one's.
    if (!again) setFound(undefined);
    shown.current?.bus.dispatch("find", { type: again ? "again" : "", query: text, caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: again === "previous", matchDiacritics: false });
  };
  const search = useRef<HTMLButtonElement>(null);

  // Only the pages near the one in sight have their words on the page. A selection of all that scrolls (Select all, below),
  // or one that holds PDF.js's own mark before the first page, is of the whole PDF: its words are read from the file, in
  // place of PDF.js's copy, which says nothing when it fails.
  const copying = useRef(false);
  const copyAll = async () => {
    if (copying.current) return;
    copying.current = true;
    let none = false;
    const done = say({ text: `Copying all of ${name}`, busy: true });
    try {
      // The clipboard is asked for with the press: Safari lets nobody write to it later.
      const text = shown.current!.viewer.getAllText().then((all) => {
        // A scan, say. Refused, the clipboard keeps what it has.
        if ((none = !all?.trim())) throw new Error("no words");
        return new Blob([all!], { type: "text/plain" });
      });
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": text })]);
      say({ text: "Copied", good: true });
    } catch {
      say({ text: none ? "This PDF has no words to copy" : `Couldn't copy all of ${name}`, problem: true });
    } finally {
      done();
      copying.current = false;
    }
  };
  const copied = useRef(copyAll);
  copied.current = copyAll;
  useEffect(() => {
    const copy = (e: ClipboardEvent) => {
      const [box, selection] = [scroller.current, getSelection()];
      const mark = box?.querySelector("#hiddenCopyElement");
      if (!box || !selection || !((selection.anchorNode === box && selection.focusNode === box) || (mark && selection.containsNode(mark)))) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      void copied.current();
    };
    window.addEventListener("copy", copy, true);
    return () => window.removeEventListener("copy", copy, true);
  }, []);

  useKeys((e) => {
    if ((e.metaKey || e.ctrlKey) && (e.shiftKey ? e.key : shortcutKey(e)) === "f") return search.current?.click(), true;
    if (pages && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && shortcutKey(e) === "a") return getSelection()?.selectAllChildren(scroller.current!), true;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") return go(page + (e.key === "ArrowRight" ? 1 : -1)), true;
    if (e.key === "+" || e.key === "=" || e.key === "-") return zoom(zoomBy(scale, e.key === "-" ? -1 : 1)), true;
    if (e.key === "0") return fitPage(), true;
  });

  return (
    <div className="pdf">
      {pages > 0 && <p className="pdf-paper">This is only what was on the screen. To print all of {name}, press Print in Preview, or download it.</p>}
      <div
        ref={scroller}
        className="pdf-scroll"
        tabIndex={0}
        aria-label={name}
        onClickCapture={(e) => {
          // A link out of the PDF opens as Alto opens links; one inside it is PDF.js's.
          const link = (e.target as Element).closest<HTMLAnchorElement>("a[href]");
          if (!link || !/^https?:/.test(link.getAttribute("href")!)) return;
          e.preventDefault();
          void alto.openExternal(link.href).catch(() => {});
        }}
      >
        <div className="pdfViewer" />
      </div>
      {locked && <Password {...locked} />}
      {pages > 0 && (
        <Tools label="PDF">
          <PageField page={page} pages={pages} onGo={go} />
          <span className="pill-line" />
          <Zoom scale={scale} fit={{ label: "Fit", icon: FitToScreenIcon, on: fit }} onFit={fitPage} onScale={zoom} />
          <span className="pill-line" />
          <Pop
            label="Find"
            side="top"
            align="end"
            focus="auto"
            tip="Find"
            className="find"
            onOpenChange={(open) => !open && find("")}
            trigger={
              <button ref={search} type="button" className="ib" aria-label="Find">
                <Icon name={Search01Icon} />
              </button>
            }
          >
            <form
              className="field"
              onSubmit={(e) => {
                e.preventDefault();
                find(query.current, "next");
              }}
            >
              <input
                aria-label="Find in this PDF"
                placeholder="Find"
                onChange={(e) => find(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  // Not by the form, which the Enter that commitFirst presses again doesn't submit.
                  e.preventDefault();
                  if (composing(e) || commitFirst(e)) return;
                  if (found?.total) find(query.current, e.shiftKey ? "previous" : "next");
                }}
              />
              {found && query.current && <span className="field-unit">{found.total ? `${found.current} of ${found.total}` : "None"}</span>}
              <IconButton icon={ArrowUp01Icon} label="Previous" side="top" disabled={!found?.total} onClick={() => find(query.current, "previous")} />
              <IconButton type="submit" icon={ArrowDown01Icon} label="Next" side="top" disabled={!found?.total} />
            </form>
          </Pop>
        </Tools>
      )}
    </div>
  );
}

/** The page in sight, of how many. Another number goes there. */
function PageField({ page, pages, onGo }: { page: number; pages: number; onGo: (page: number) => void }) {
  const [draft, setDraft] = useState<string>();
  const take = () => {
    const n = Number.parseInt(draft ?? "", 10);
    setDraft(undefined);
    if (Number.isFinite(n)) onGo(n);
  };
  return (
    <label className="pages">
      <input
        aria-label={`Page, of ${pages}`}
        inputMode="numeric"
        value={draft ?? page}
        style={{ width: `${Math.max(2, String(pages).length) + 0.6}ch` }}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={take}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !composing(e) && !commitFirst(e)) e.currentTarget.blur();
          else if (escapes(e)) setDraft(undefined);
        }}
      />
      <span>of {pages}</span>
    </label>
  );
}

function Password({ wrong, open }: { wrong: boolean; open: (password: string) => void }) {
  const [text, setText] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text) open(text);
  };
  return (
    <form className="notice-page" onSubmit={submit}>
      <p className="notice-name">This PDF has a password</p>
      <label className="field">
        <input type="password" autoComplete="off" autoFocus aria-label="Password" placeholder="Password" value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {wrong && <p className="quiet" role="alert">That isn't its password. Try again.</p>}
      <button type="submit" className="solid-btn" disabled={!text}>
        Open
      </button>
    </form>
  );
}
