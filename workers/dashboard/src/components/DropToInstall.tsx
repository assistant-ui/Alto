import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { installFromFile, openFile } from "../lib/apps";
import { consumeLaunchQueue, isIos } from "../lib/pwa";

const INSTALL_FILES = "appos:install-files";

/** Installs files the same way a drop does (useAppFilePicker). */
function installFiles(files: File[]) {
  window.dispatchEvent(new CustomEvent<File[]>(INSTALL_FILES, { detail: files }));
}

/**
 * A hidden picker for a .swbn or .wbn that installs what is picked like a drop (Home's Add, Dev's Upload): render
 * `input`, open it with `pick`. iOS greys out files whose type it doesn't know when `accept` lists custom extensions,
 * so there it takes any file and installFromFile checks the extension.
 */
export function useAppFilePicker() {
  const ref = useRef<HTMLInputElement>(null);
  return {
    pick: () => ref.current?.click(),
    input: (
      <input
        ref={ref}
        type="file"
        accept={isIos() ? "" : ".swbn,.wbn"}
        aria-label="App file to install"
        hidden
        onChange={(e) => {
          const picked = [...(e.target.files ?? [])];
          e.target.value = "";
          installFiles(picked);
        }}
      />
    ),
  };
}

function hasFiles(e: DragEvent) {
  return [...(e.dataTransfer?.types ?? [])].includes("Files");
}

/**
 * Installs a .swbn or .wbn dropped anywhere on the page, or picked with an
 * Upload button (useAppFilePicker), or opened with installed appOS (the
 * manifest's file_handlers, Chromium). Shows a full-page overlay
 * while a file is dragged over, then returns to the home screen.
 */
export function DropToInstall() {
  const [dragging, setDragging] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const depth = useRef(0);
  const navigate = useNavigate();

  useEffect(() => {
    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current++;
      setDragging(true);
    };
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = "copy";
    };
    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setDragging(false);
    };
    // A drop or Upload puts the app on Home (organizing, like a desktop).
    const install = async (files: File[]) => {
      if (files.length === 0) return;
      navigate("/home");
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
      if (!hasFiles(e)) return;
      depth.current = 0;
      setDragging(false);
      if (e.defaultPrevented) return;
      e.preventDefault();
      void install([...(e.dataTransfer?.files ?? [])]);
    };
    const onInstall = (e: Event) => void install((e as CustomEvent<File[]>).detail);
    // A .swbn/.wbn opened with installed appOS (manifest file_handlers).
    consumeLaunchQueue((files) => void open(files));
    window.addEventListener(INSTALL_FILES, onInstall);
    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    return () => {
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
