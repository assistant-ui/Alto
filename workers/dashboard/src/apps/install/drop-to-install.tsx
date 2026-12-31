import { lazy, useEffect, useRef, useState } from "react";
import { LazyPart } from "../../components/error-boundary";
import { useLocation, useNavigate } from "react-router";
import { installFromFile, openFile } from "./bundle-file";
import { openApp } from "../../files/opening/open-app";
import { tabAt } from "../../shell/tabs/navigation/addresses";
import { openAt, useShowing } from "../../shell/tabs/opening";
import { consumeLaunchQueue } from "../../shell/pwa";
import { failed, say } from "../../shell/panels/say";
import { stillHere } from "../../shell/tabs/navigation/still-here";

const INSTALL_FILES = "alto:install-files";

/** Takes files the same way a drop does (useAppFilePicker). */
function installFiles(files: File[]) {
  window.dispatchEvent(new CustomEvent<File[]>(INSTALL_FILES, { detail: files }));
}

/** The longest the overlay stays once the app's tab is open: a slow one then shows as it loads, as any open does. */
const COVER_MS = 5_000;

const AppFileDialog = lazy(() => import("../../components/app-file-dialog"));
/** A release key by its name, also one an iPhone put a number after ("App.altokey 2"). */
const KEY_NAME = /\.altokey(?: \d+)?$/i;
const ReleaseKeyDialog = lazy(() => import("../../developer/release-key-dialog"));

/**
 * Add's "App file…" (Home's, Dev's): a dialog with a file dropper that takes what is dropped or picked like a drop
 * on the page. Render `input`, open it with `pick`.
 */
export function useAppFilePicker() {
  const [open, setOpen] = useState(false);
  return {
    pick: () => setOpen(true),
    input: open && (
      <LazyPart name="app-file" title="The dialog" onFail={() => setOpen(false)}>
        <AppFileDialog onClose={() => setOpen(false)} onFile={(file) => installFiles([file])} />
      </LazyPart>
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
 * Adds and opens a .wbn dropped anywhere on the page, or picked in Add's
 * "App file…" (useAppFilePicker), or opened with installed Alto (the
 * manifest's file_handlers, Chromium). Shows a full-page overlay
 * while a file is dragged over, which stays after the drop until the app shows. A
 * drag that starts in the page (an image, a link) is never an app file, though
 * Chromium and WebKit give a dragged image "Files" too.
 */
export function DropToInstall() {
  const [dragging, setDragging] = useState(false);
  // The drop being opened: `from`, the place in history it was dropped at. The overlay stays over the way from there: the
  // app's start page, or its file's tab until the app has painted.
  const [opening, setOpening] = useState<{ from: string; words: string }>();
  /** Apps' release keys that came as files. The first is opened, and the dialog names the others. */
  const [keyFiles, setKeyFiles] = useState<File[]>([]);
  const depth = useRef(0);
  const navigate = useNavigate();
  const { key, pathname } = useLocation();
  const tab = tabAt(pathname)?.id;
  const showing = useShowing(tab ?? "");
  const moved = !!opening && opening.from !== key;
  const over = moved && (!tab || showing);
  useEffect(() => {
    if (over) setOpening(undefined);
  }, [over]);
  useEffect(() => {
    if (!moved) return;
    const timer = setTimeout(() => setOpening(undefined), COVER_MS);
    return () => clearTimeout(timer);
  }, [moved]);
  useEffect(() => {
    if (!opening) return;
    // The person goes on with something else.
    const done = () => setOpening(undefined);
    addEventListener("pointerdown", done, true);
    addEventListener("keydown", done, true);
    return () => {
      removeEventListener("pointerdown", done, true);
      removeEventListener("keydown", done, true);
    };
  }, [opening]);
  const here = useRef(key);
  here.current = key;

  useEffect(() => {
    // dragstart fires only for a drag from this page; dragend, wherever it was dropped or if it was cancelled, but not
    // here once what was dragged has left the page.
    let from: Node | undefined;
    const inside = () => !!from?.isConnected;
    const clear = () => {
      depth.current = 0;
      setDragging(false);
    };
    const onStart = (e: DragEvent) => {
      from = e.target as Node;
      clear();
    };
    const onEnd = () => {
      from = undefined;
      clear();
    };
    const onEnter = (e: DragEvent) => {
      if (inside() || !hasFiles(e)) return;
      e.preventDefault();
      depth.current++;
      setDragging(true);
    };
    const onOver = (e: DragEvent) => {
      if (inside() || !hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = "copy";
    };
    // Each element entered is left again: the count reaches 0 when the drag leaves the page.
    const onLeave = (e: DragEvent) => {
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0 || leftWindow(e)) clear();
    };
    // A drop or "App file…": one app opens, as a click on its icon on Home does. Several are put on Home, which shows them.
    // Whether an open is on its way, which moves to another place in history (openAt).
    const install = async (files: File[]): Promise<boolean> => {
      const keys = files.filter((f) => KEY_NAME.test(f.name));
      if (keys.length) {
        // The app first: the key looks for it.
        const opens = keys.length < files.length && (await install(files.filter((f) => !keys.includes(f))));
        setKeyFiles(keys);
        return opens;
      }
      const still = stillHere("pathname");
      const added: string[] = [];
      const here: string[] = [];
      const problems: string[] = [];
      for (const file of files) {
        try {
          const { app, added: isNew, older } = await installFromFile(file);
          if (older) problems.push(`You have a newer version of ${app.name} already, so this file changed nothing.`);
          if (files.length === 1) {
            if (older) say(problems[0]!);
            const id = await openApp(app.id);
            // Not over a person who went elsewhere meanwhile.
            if (!id || !still()) return false;
            openAt({ id }, navigate);
            return true;
          }
          (isNew ? added : here).push(app.name);
        } catch (error) {
          const why = error instanceof Error ? error.message : String(error);
          problems.push(files.length === 1 ? why : `${file.name}: ${why}`);
        }
      }
      if (added.length + here.length && still()) navigate("/");
      // One message, as a second would take the first one's place.
      const said = [
        added.length ? `Added ${added.join(", ")}` : "",
        here.length ? `${here.join(", ")} ${here.length > 1 ? "are" : "is"} already here` : "",
        ...problems,
      ].filter(Boolean).join(". ");
      if (said) say(said, problems.length > 0);
      return false;
    };
    // A file opened with installed Alto just runs: its live file goes to Recent.
    const open = async (files: File[]) => {
      for (const file of files) {
        try {
          const id = await openFile(file);
          navigate(`/apps/${id}`);
        } catch (error) {
          failed(error);
        }
      }
    };
    const onDrop = (e: DragEvent) => {
      clear();
      if (inside() || !hasFiles(e)) return;
      if (e.defaultPrevented) return;
      e.preventDefault();
      const files = [...(e.dataTransfer?.files ?? [])];
      const drop = { from: here.current, words: files.length > 1 ? "Adding…" : "Opening…" };
      setOpening(drop);
      void install(files).then((opens) => {
        if (!opens) setOpening((now) => (now === drop ? undefined : now));
      });
    };
    const onInstall = (e: Event) => void install((e as CustomEvent<File[]>).detail);
    // A .wbn opened with installed Alto (manifest file_handlers).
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

  const words = dragging ? "Drop to open" : over ? undefined : opening?.words;
  const [keyFile, ...others] = keyFiles;
  if (keyFile) {
    return (
      <LazyPart name="release-key" title="Release key">
        <ReleaseKeyDialog file={keyFile} others={others} onClose={() => setKeyFiles([])} onDraft={(id) => navigate(`/dev/${id}`)} />
      </LazyPart>
    );
  }
  return (
    words && (
      <div className="drop-overlay fixed inset-0 z-30 grid place-items-center p-3 bg-[color-mix(in_srgb,var(--bg)_82%,transparent)] [backdrop-filter:blur(6px)] pointer-events-none [&_span]:grid [&_span]:place-items-center [&_span]:w-full [&_span]:h-full [&_span]:[border:1.5px_dashed_var(--muted)] [&_span]:rounded-lg [&_span]:text-foreground [&_span]:text-[length:15px] [&_span]:font-book" aria-hidden>
        <span>{words}</span>
      </div>
    )
  );
}
