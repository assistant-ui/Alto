import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from "react";
import { useNavigate } from "react-router";
import { desktop, newTerminalId, setTerminalCwd } from "../terminal/bridge";
import { placeNextWindow } from "./Launcher";
import type { Camera } from "./geometry";
import { isImageFile } from "./images";

// Folders (and files) dropped on the canvas in appOS Desktop: desktop-style
// icons in world coordinates, so they pan and zoom with the windows. The
// real path comes from main (the preload reads it off the dropped File);
// main only ever uses it as a terminal's cwd or to reveal it in Finder.
// Kept in localStorage (appos:canvas-icons), like the layout.

export interface DesktopIcon {
  id: string;
  path: string;
  name: string;
  dir: boolean;
  /** The icon's top-left, in world coordinates. */
  x: number;
  y: number;
}

const KEY = "appos:canvas-icons";
export const ICON_W = 96;
const ICON_H = 92;

function load(): DesktopIcon[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    if (Array.isArray(raw)) {
      return raw.filter(
        (i): i is DesktopIcon =>
          !!i && typeof i.id === "string" && typeof i.path === "string" && typeof i.x === "number" && typeof i.y === "number",
      );
    }
  } catch {
    // Garbage or blocked storage.
  }
  return [];
}

let icons: DesktopIcon[] = typeof localStorage === "undefined" ? [] : load();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;

function flush() {
  clearTimeout(timer);
  timer = undefined;
  try {
    localStorage.setItem(KEY, JSON.stringify(icons));
  } catch {
    // Not persisted.
  }
}

function set(next: DesktopIcon[], now = false) {
  icons = next;
  if (now) flush();
  else {
    clearTimeout(timer);
    timer = setTimeout(flush, 150);
  }
  listeners.forEach((l) => l());
}

if (typeof window !== "undefined") window.addEventListener("pagehide", () => timer !== undefined && flush());

export function useIcons(): DesktopIcon[] {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => icons,
    () => icons,
  );
}

const randomId = () => `icon-${Math.random().toString(16).slice(2, 10)}`;

export function addIcon(icon: Omit<DesktopIcon, "id">) {
  set([...icons, { ...icon, id: randomId() }], true);
}

export function moveIcon(id: string, x: number, y: number) {
  set(icons.map((i) => (i.id === id ? { ...i, x, y } : i)));
}

export function removeIcon(id: string) {
  set(
    icons.filter((i) => i.id !== id),
    true,
  );
}

/** The folder a terminal for this icon starts in (a file's own folder). */
const folderOf = (i: DesktopIcon) => (i.dir ? i.path : i.path.replace(/\/[^/]*$/, "") || "/");

/**
 * Drops of folders and files on the canvas become icons where they land.
 * App bundles (.swbn, .wbn) are left to DropToInstall. Desktop only: in a
 * plain browser a File has no path.
 */
export function useFolderDrop(hidden: boolean, viewport: () => HTMLElement | null, camera: () => Camera) {
  useEffect(() => {
    if (hidden) return;
    const files = desktop()?.files;
    if (!files) return;
    const onDrop = (e: DragEvent) => {
      const el = viewport();
      // Images become image notes (useImageInput, Annotations.tsx).
      const list = [...(e.dataTransfer?.files ?? [])].filter((f) => !isImageFile(f));
      if (!el || list.length === 0 || list.some((f) => /\.s?wbn$/i.test(f.name))) return;
      const box = el.getBoundingClientRect();
      if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) return;
      e.preventDefault();
      const cam = camera();
      const at = { x: (e.clientX - box.left - cam.x) / cam.z, y: (e.clientY - box.top - cam.y) / cam.z };
      const pending = list.map((f) => files.dropped(f));
      void (async () => {
        let n = 0;
        for (const p of pending) {
          const d = await p.catch(() => null);
          if (!d) continue;
          addIcon({ path: d.path, name: d.name, dir: d.dir, x: Math.round(at.x - ICON_W / 2 + n * (ICON_W + 8)), y: Math.round(at.y - 36) });
          n++;
        }
      })();
    };
    // Before DropToInstall's window listener, which sees defaultPrevented.
    window.addEventListener("drop", onDrop, { capture: true });
    return () => window.removeEventListener("drop", onDrop, { capture: true });
  }, [hidden, viewport, camera]);
}

/** The icons, in the canvas world. */
export function DesktopIcons({ zoom }: { zoom: number }) {
  const list = useIcons();
  const navigate = useNavigate();
  const [selected, setSelected] = useState<string>();
  const drag = useRef<{ id: string; x: number; y: number; ix: number; iy: number; moved: boolean } | null>(null);

  useEffect(() => {
    if (!selected) return;
    const clear = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.(`[data-icon-id="${selected}"]`)) setSelected(undefined);
    };
    window.addEventListener("pointerdown", clear, true);
    return () => window.removeEventListener("pointerdown", clear, true);
  }, [selected]);

  if (list.length === 0) return null;

  const openTerminal = (i: DesktopIcon) => {
    const id = newTerminalId();
    setTerminalCwd(id, folderOf(i));
    // Centred to the right of the icon (or the nearest free slot).
    placeNextWindow({ x: i.x + ICON_W + 24 + 450, y: i.y + 300 });
    navigate(`/apps/${id}`);
  };

  const down = (e: ReactPointerEvent, i: DesktopIcon) => {
    e.stopPropagation();
    if (e.button !== 0 && e.pointerType === "mouse") return;
    setSelected(i.id);
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag.current = { id: i.id, x: e.clientX, y: e.clientY, ix: i.x, iy: i.y, moved: false };
  };
  const move = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    d.moved = true;
    moveIcon(d.id, Math.round(d.ix + dx / zoom), Math.round(d.iy + dy / zoom));
  };
  const up = () => {
    drag.current = null;
  };

  return (
    <div className="canvas-icons">
      {list.map((i) => (
        <button
          key={i.id}
          type="button"
          className={`canvas-icon${selected === i.id ? " selected" : ""}`}
          data-icon-id={i.id}
          title={i.path}
          aria-label={i.name}
          style={{ transform: `translate(${i.x}px, ${i.y}px)`, width: ICON_W, height: ICON_H }}
          onPointerDown={(e) => down(e, i)}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onDoubleClick={(e) => {
            e.stopPropagation();
            openTerminal(i);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") openTerminal(i);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setSelected(i.id);
            const files = desktop()?.files;
            if (!files) return;
            void files.menu(i.path, { x: e.clientX, y: e.clientY }).then((choice) => {
              if (choice === "terminal") openTerminal(i);
              else if (choice === "remove") removeIcon(i.id);
            });
          }}
        >
          {i.dir ? <FolderGlyph /> : <FileGlyph />}
          <span className="canvas-icon-name">{i.name}</span>
        </button>
      ))}
    </div>
  );
}

function FolderGlyph() {
  return (
    <svg className="canvas-icon-glyph" viewBox="0 0 64 52" width="64" height="52" aria-hidden>
      <defs>
        <linearGradient id="appos-folder-back" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#5fb4f5" />
          <stop offset="1" stopColor="#3c95e0" />
        </linearGradient>
        <linearGradient id="appos-folder-front" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8fd0fb" />
          <stop offset="1" stopColor="#5eb2f2" />
        </linearGradient>
      </defs>
      <path d="M3 8a4 4 0 0 1 4-4h15.5a4 4 0 0 1 3 1.4L28.6 9H57a4 4 0 0 1 4 4v33a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4z" fill="url(#appos-folder-back)" />
      <path d="M3 17a4 4 0 0 1 4-4h50a4 4 0 0 1 4 4v29a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4z" fill="url(#appos-folder-front)" />
      <path d="M3.5 17.5h57" stroke="#fff" strokeOpacity=".45" strokeWidth="1" />
    </svg>
  );
}

function FileGlyph() {
  return (
    <svg className="canvas-icon-glyph" viewBox="0 0 64 52" width="64" height="52" aria-hidden>
      <path d="M18 2h20l12 12v34a2 2 0 0 1-2 2H18a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="#fff" stroke="#c9c9c9" />
      <path d="M38 2v10a2 2 0 0 0 2 2h10" fill="#ececec" stroke="#c9c9c9" />
    </svg>
  );
}
