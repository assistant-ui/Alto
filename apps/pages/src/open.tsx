import "./styles.css";
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { alertDialog } from "@ui-sdk/core/alert-dialog";
import { dialog } from "@ui-sdk/core/dialog";
import { menu } from "@ui-sdk/core/menu";
import { popover } from "@ui-sdk/core/popover";
import { tooltip } from "@ui-sdk/core/tooltip";
import { errorText } from "alto-ui/error-text";
import { SkeletonReveal } from "alto-ui/kit";
import "alto-ui/kit/theme";
import { templateOnCard } from "alto-ui/templates";
import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { useFirstContent } from "../../shared/first-content";
import type { State } from "../backend/src/host";
import { dropCopy, keepsCopy, onBack, onLeft, readCopy, type Copy } from "./kept-copy";
import type { Template } from "./templates";
import { shapeOf, Wait, type Shape } from "./wait";

type View = typeof import("./main");
type Opened = { view?: View; worker?: LiveWorker; keeps?: string; template?: Template; problem?: string; file?: string; copy?: Copy<State> };

/** The page behind its skeleton, which fades into it once the file is found and its state is here. */
function App() {
  const [shown, setShown] = useState<Opened>();
  const [settled, setSettled] = useState(false);
  const [shape, setShape] = useState<Shape>();
  /** Each time the file is asked for: as the page starts, and again while a kept copy shows in its place. */
  const [turn, setTurn] = useState(0);
  const again = useCallback(() => setTurn((n) => n + 1), []);
  useEffect(() => {
    let current = true;
    const offLeft = onLeft(() => {
      current = false;
      setShown((now) => ({ problem: now?.problem ?? "Sign in again to open this page." }));
    });
    const offBack = onBack(() => {
      if (!current) again();
    });
    const off = () => {
      offLeft();
      offBack();
    };
    void start((file) => current && setShape(shapeOf(file))).then(
      (next) => {
        if (!current) return;
        if (next.worker || next.template) off();
        // A copy that showed goes now, and the page has nothing to show until its state is here.
        if (next.worker) setSettled(false);
        setShown(next);
      },
      (error) => current && setShown({ problem: errorText(error) }),
    );
    return () => {
      current = false;
      off();
    };
  }, [turn, again]);
  const view = shown?.view;
  const away = !!shown?.copy;
  useFirstContent(away ? "offline" : shown?.problem ? "failed" : shown?.template && settled ? "read-only" : undefined);
  useEffect(() => {
    if (!away) return;
    const asks = setTimeout(again, AGAIN_MS);
    addEventListener("online", again);
    return () => (clearTimeout(asks), removeEventListener("online", again));
  }, [away, again, shown]);
  const settle = useCallback(() => setSettled(true), []);
  return (
    <div className="load">
      <SkeletonReveal loading={!shown?.problem && !settled} skeleton={<Wait shape={shape} />}>
        {view && shown.worker ? (
          <view.Page worker={shown.worker} keeps={shown.keeps} onSettled={settle} />
        ) : view && shown.template ? (
          <view.TemplatePage template={shown.template} onSettled={settle} />
        ) : view && shown.copy ? (
          <view.KeptPage file={shown.file!} copy={shown.copy} onAgain={again} onSettled={settle} />
        ) : (
          shown?.problem && (
            <div className="alone" role="alert">
              <p>{shown.problem}</p>
            </div>
          )
        )}
      </SkeletonReveal>
    </div>
  );
}

/** The page's code; undefined, and reported, where it doesn't load. */
const loadView = (): Promise<View | undefined> => import("./main").catch((e: unknown) => void reportError(e));
const UNLOADED = "The page didn't load. Check your connection and open it again.";
/** How often a file that can't be reached is asked again while its kept copy shows. */
const AGAIN_MS = 10_000;
/**
 * The file's own no: it isn't shared with the person, or it is gone. Only that ends a kept copy. Anything else that keeps
 * the file from opening is a way of not reaching it now (no network, no token, no answer in time, whatever throws on
 * the way), and it may well be there.
 */
const GONE = new Set(["not-member", "missing", "not-found", "no-actor"]);
const fileSaysNo = (e: unknown) => e instanceof CloudError && GONE.has(e.code);

/**
 * The file Alto opened the app on, or one the person picks; with none, in a card of Alto's, the template it asks to see. `onFile`: which it is, as soon as that is known.
 * `keeps`: where a copy of the page may be kept (kept-copy.ts). `copy`, of `file`: the one to show, as the file can't be reached now.
 */
async function start(onFile: (id: string) => void): Promise<Opened> {
  const card = await templateOnCard((name) => name);
  if (card) {
    const view = await loadView();
    const template = view?.templateNamed(card);
    if (!view) return { problem: UNLOADED };
    if (template) return { view, template };
  }
  let id: string | undefined;
  let keeps: string | undefined;
  try {
    const file = await alto.liveFile();
    keeps = keepsCopy(file);
    id = file?.actor ?? (await alto.files.open({ kind: "Pages" }))?.ids[0];
  } catch (e) {
    return { problem: `Open Pages from Alto. (${errorText(e)})` };
  }
  if (!id) return { problem: "Open a page from Alto's Home." };
  onFile(id);
  const loading = loadView();
  try {
    const worker = await alto.liveWorkers.open(id);
    const view = await loading;
    return view ? { view, worker, keeps } : { problem: UNLOADED };
  } catch (e) {
    if (keeps && fileSaysNo(e)) dropCopy(keeps);
    if (!keeps || fileSaysNo(e)) return { problem: errorText(e) };
    const view = await loading;
    if (!view) return { problem: UNLOADED };
    return { view, problem: errorText(e), file: id, copy: await readCopy<State>(keeps) };
  }
}

// The page's letters, before its words: words drawn in others first jump, and all of the page is laid out again.
for (const face of ["Geist", "Geist Mono"]) void document.fonts.load(`1em "${face}"`).catch(() => {});
// The first popup of each kind writes a rule of its own on the document, and the browser then styles and lays out all of it
// again. Made and gone here, each writes its rule while that is only the skeleton, not as the page is read.
for (const popup of [alertDialog, dialog, menu, popover, tooltip]) popup({ id: "", open: false }).destroy();
createRoot(document.getElementById("root")!).render(<App />);
