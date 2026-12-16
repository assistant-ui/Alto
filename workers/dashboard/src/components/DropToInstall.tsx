import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { installFromFile, openFile } from "../lib/apps";
import { consumeLaunchQueue } from "../lib/pwa";

const INSTALL_FILES = "appos:install-files";

/** Installs files the same way a drop does (useAppFilePicker). */
function installFiles(files: File[]) {
  window.dispatchEvent(new CustomEvent<File[]>(INSTALL_FILES, { detail: files }));
}

const AppFileDialog = lazy(() => import("./AppFileDialog"));

/**
 * Add's "App file…" (Home's, Dev's): a dialog with a file dropper that installs what is dropped or picked like a drop
 * on the page. Render `input`, open it with `pick`.
 */
export function useAppFilePicker() {
  const [open, setOpen] = useState(false);
  return {
    pick: () => setOpen(true),
    input: open && (
      <Suspense>
        <AppFileDialog onClose={() => setOpen(false)} onFile={(file) => installFiles([file])} />
      </Suspense>
    ),
  };
}

function hasFiles(e: DragEvent) {
  return [...(e.dataTransfer?.types ?? [])].includes("Files");
}

/** The pointer left the window: a dragleave into nothing, or onto its edge (WebKit gives no relatedTarget at all). */
function leftWindow(e: DragEvent) {
  return e.relatedTarget === null && (e.clientX <= 0 || e.clientY <= 0 || e.clientX >= innerWidth || e.clientY >= innerHeight);
}

/**
 * Installs a .swbn or .wbn dropped anywhere on the page, or picked with an
 * Upload button (useAppFilePicker), or opened with installed appOS (the
 * manifest's file_handlers, Chromium). Shows a full-page overlay
 * while a file is dragged over, then returns to the home screen. A drag that
 * starts in the page (an image, a link) is never an install, though Chromium
 * and WebKit give a dragged image "Files" too.
 */
export function DropToInstall() {
  const [dragging, setDragging] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const depth = useRef(0);
  const navigate = useNavigate();

  useEffect(() => {
    // dragstart fires only for a drag from this page; dragend, wherever it was dropped or if it was cancelled.
    let inside = false;
    const clear = () => {
      depth.current = 0;
      setDragging(false);
    };
    const onStart = () => {
      inside = true;
      clear();
    };
    const onEnd = () => {
      inside = false;
      clear();
    };
    const onEnter = (e: DragEvent) => {
      if (inside || !hasFiles(e)) return;
      e.preventDefault();
      depth.current++;
      setDragging(true);
    };
    const onOver = (e: DragEvent) => {
      if (inside || !hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = "copy";
    };
    // Each element entered is left again: the count reaches 0 when the drag leaves the page.
    const onLeave = (e: DragEvent) => {
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0 || leftWindow(e)) clear();
    };
    // A drop or Upload puts the app on Home (organizing, like a desktop).
    const install = async (files: File[]) => {
      if (files.length === 0) return;
      navigate("/");
      for (const file of files) {
        try {
          const app = await installFromFile(file);
          setMessage({ text: `Added ${app.name}`, error: false });
        } catch (error) {
          setMessage({
            text: error instanceof Error ? error.message : String(error),
            error: true,
          });
        }
      }
    };
    // A file opened with installed appOS just runs: its live file goes to Recent.
    const open = async (files: File[]) => {
      for (const file of files) {
        try {
          const id = await openFile(file);
          navigate(`/apps/${id}`);
        } catch (error) {
          setMessage({ text: error instanceof Error ? error.message : String(error), error: true });
        }
      }
    };
    const onDrop = (e: DragEvent) => {
      clear();
      if (inside || !hasFiles(e)) return;
      if (e.defaultPrevented) return;
      e.preventDefault();
      void install([...(e.dataTransfer?.files ?? [])]);
    };
    const onInstall = (e: Event) => void install((e as CustomEvent<File[]>).detail);
    // A .swbn/.wbn opened with installed appOS (manifest file_handlers).
    consumeLaunchQueue((files) => void open(files));
    window.addEventListener(INSTALL_FILES, onInstall);
    window.addEventListener("dragstart", onStart);
    window.addEventListener("dragend", onEnd);
    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragstart", onStart);
      window.removeEventListener("dragend", onEnd);
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener(INSTALL_FILES, onInstall);
    };
  }, [navigate]);

  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(null), message.error ? 6000 : 2500);
    return () => clearTimeout(t);
  }, [message]);

  return (
    <>
      {dragging && (
        <div className="drop-overlay" aria-hidden>
          <span>Drop to install</span>
        </div>
      )}
      {message && (
        <div className={`toast${message.error ? " error" : ""}`} role="status">
          {message.text}
        </div>
      )}
    </>
  );
}
