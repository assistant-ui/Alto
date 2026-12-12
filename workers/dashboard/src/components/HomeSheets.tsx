// Home's apps grid, menus and sheets: Trash, built-ins, Open by URL and a
// confirm dialog. Native <dialog>s, styled like App info.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "./AppIcon";
import { useTabInfo } from "../lib/tabs";
import { type TrashFile } from "../lib/files";
import { daysLeft } from "../lib/live-workers/model";

/** Asks Home to show "Open by URL" (appOS's menu sends it). */
export const OPEN_URL = "appos:open-url";

export interface MenuItem {
  label: string;
  run: () => void;
  danger?: boolean;
  /** A rule above this item. */
  separator?: boolean;
}

/** A context menu at (x, y), kept on screen. */
export function Menu({ label, items, x, y, onClose }: { label: string; items: MenuItem[]; x: number; y: number; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useEffect(() => {
    const el = ref.current!;
    const { width, height } = el.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - height - 8)),
    });
    el.querySelector("button")?.focus();
    const onDown = (e: Event) => {
      if (!el.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("blur", onClose);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onClose);
    };
  }, [x, y, onClose]);

  // In <body>: on the canvas layout Home sits in a transformed window, which
  // would make position: fixed relative to that window.
  return createPortal(
    <div ref={ref} className="menu" role="menu" aria-label={label} style={{ left: pos.left, top: pos.top }}>
      {items.map((item) => (
        <div key={item.label} role="none">
          {item.separator && <hr />}
          <button
            role="menuitem"
            className={item.danger ? "danger" : undefined}
            onClick={() => {
              onClose();
              item.run();
            }}
          >
            {item.label}
          </button>
        </div>
      ))}
    </div>,
    document.body,
  );
}

/** A modal sheet: opens on mount, closes on Escape or a click outside. */
export function useSheet(onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return {
    ref,
    onClose,
    onClick: (e: React.MouseEvent<HTMLDialogElement>) => {
      if (e.target === e.currentTarget) ref.current?.close();
    },
  };
}

/** How long ago, tersely: "now", "5m", "3h", "2d", or a date. */
export function ago(t: number, now = Date.now()): string {
  const s = Math.max(0, (now - t) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
  return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** One app on Home: its icon and name, opened by a click; its menu by a right-click or a long press. */
export interface AppsItem {
  key: string;
  name: string;
  icon?: string;
  appKey: string;
  /** "Update available", with a badge. */
  update?: string;
  open: () => void;
  /** A press that may become a click: starts what opening takes (src/lib/opening.ts). */
  press?: () => void;
  /** The press ended without a click. */
  unpress?: () => void;
  /** Mouse hover intent over the tile. */
  hover?: () => void;
  /** Mouse left the tile without pressing. */
  unhover?: () => void;
  menu?: (x: number, y: number) => void;
}

/**
 * Home's apps (decision 26): every app here, the built-ins and the App
 * Store. Opening one goes into it, or to its start page for a file-based app (src/lib/files.ts, openApp).
 */
export function AppGrid({ items, label = "Apps", className = "" }: { items: AppsItem[]; label?: string; className?: string }) {
  // A long press on a phone opens an app's menu, like a right-click; the click that ends it opens nothing.
  const pressed = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  return (
    <ul className={`app-grid ${className}`.trim()} aria-label={label}>
      {items.map((a) => (
        <li key={a.key} data-id={a.key}>
          <button
            type="button"
            className="app-icon"
            aria-description={a.update ? "Update available" : undefined}
            onClick={(e) => {
              if (pressed.current) {
                pressed.current = false;
                e.preventDefault();
                return;
              }
              a.open();
            }}
            onContextMenu={(e) => {
              if (!a.menu) return;
              e.preventDefault();
              const r = e.currentTarget.getBoundingClientRect();
              a.menu(e.clientX || r.left + r.width / 2, e.clientY || r.bottom);
            }}
            onPointerMove={(e) => {
              if (e.pointerType === "mouse" && e.buttons === 0) a.hover?.();
            }}
            onPointerLeave={(e) => {
              if (e.pointerType === "mouse" && e.buttons === 0) a.unhover?.();
            }}
            onPointerDown={(e) => {
              pressed.current = false;
              if (e.button === 0) a.press?.();
              if (e.pointerType !== "touch" || !a.menu) return;
              const { clientX: x, clientY: y } = e;
              window.clearTimeout(timer.current);
              timer.current = window.setTimeout(() => {
                pressed.current = true;
                a.menu?.(x, y);
              }, 500);
            }}
            onPointerUp={() => window.clearTimeout(timer.current)}
            onPointerCancel={() => {
              window.clearTimeout(timer.current);
              a.unhover?.();
              a.unpress?.();
            }}
          >
            <AppIcon name={a.name} icon={a.icon} appKey={a.appKey} />
            {a.update && <span className="update-badge" aria-hidden="true" title={`Update available: ${a.update}`} />}
            <span className="app-label">{a.name}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** A built-in desktop app's launcher (Terminal, Browser): its open tabs, with New. */
export function BuiltinSheet({
  name,
  icon,
  subtitle,
  ids,
  numbered,
  onClose,
  onOpen,
  onNew,
}: {
  name: string;
  icon: string;
  subtitle: string;
  ids: string[];
  /** Rows are "Name 1", "Name 2"; otherwise each tab's own name. */
  numbered?: boolean;
  onClose: () => void;
  onOpen: (id: string) => void;
  onNew: () => void;
}) {
  const sheet = useSheet(onClose);
  return (
    <dialog {...sheet} className="app-info sheet launcher" aria-labelledby="builtin-title">
      <div className="app-info-head">
        <AppIcon name={name} icon={icon} appKey={name.toLowerCase()} />
        <div>
          <h2 id="builtin-title">{name}</h2>
          <p className="app-publisher">{subtitle}</p>
        </div>
      </div>
      {ids.length === 0 ? (
        <p className="sheet-empty">None open.</p>
      ) : (
        <ul className="file-list" aria-label={`Open ${name} windows`}>
          {ids.map((id, i) => (
            <BuiltinRow key={id} id={id} label={numbered ? `${name} ${i + 1}` : undefined} fallback={name} onOpen={onOpen} />
          ))}
        </ul>
      )}
      <form method="dialog" className="app-info-actions">
        <button className="ghost">Done</button>
        <button type="button" onClick={onNew}>
          New
        </button>
      </form>
    </dialog>
  );
}

function BuiltinRow({ id, label, fallback, onOpen }: { id: string; label?: string; fallback: string; onOpen: (id: string) => void }) {
  const info = useTabInfo(id);
  return (
    <li>
      <button className="file-open" onClick={() => onOpen(id)}>
        <span className="file-title">{label ?? info?.name ?? fallback}</span>
        <span className="file-meta">Open</span>
      </button>
    </li>
  );
}

/** Trash: the cloud files the user deleted, each with its days left, Restore and Delete now. */
export function TrashSheet({
  files,
  onClose,
  onRestore,
  onPurge,
}: {
  files: TrashFile[];
  onClose: () => void;
  onRestore: (t: TrashFile) => Promise<void>;
  onPurge: (t: TrashFile) => void;
}) {
  const sheet = useSheet(onClose);
  const [error, setError] = useState<string | null>(null);
  const now = Date.now();
  return (
    <dialog {...sheet} className="app-info sheet launcher trash" aria-labelledby="trash-title">
      <h2 id="trash-title">Trash</h2>
      <p className="sheet-text">Files here are deleted for good after 30 days.</p>
      {files.length === 0 ? (
        <p className="sheet-empty">Trash is empty.</p>
      ) : (
        <ul className="file-list" aria-label="Deleted files">
          {files.map((t) => {
            const left = daysLeft(t.deleted, now);
            return (
              <li key={t.key} data-file={t.key}>
                <span className="file-open trash-file">
                  <AppIcon name={t.app.name} icon={t.app.icon} appKey={t.app.key} />
                  <span className="file-title">{t.title}</span>
                  <span className="file-meta">{left === 1 ? "1 day left" : `${left} days left`}</span>
                </span>
                <button className="ghost" onClick={() => onRestore(t).then(() => setError(null), (e: Error) => setError(e.message))}>
                  Restore
                </button>
                <button className="ghost danger" onClick={() => onPurge(t)}>
                  Delete now
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {error && (
        <p className="error sheet-error" role="alert">
          {error}
        </p>
      )}
      <form method="dialog" className="app-info-actions">
        <button className="ghost">Done</button>
      </form>
    </dialog>
  );
}

/** Are you sure? For deleting data. */
export function ConfirmDialog({
  title,
  text,
  action,
  onClose,
  onConfirm,
}: {
  title: string;
  text: string;
  action: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const sheet = useSheet(onClose);
  return (
    <dialog {...sheet} className="app-info sheet confirm" role="alertdialog" aria-labelledby="confirm-title">
      <h2 id="confirm-title">{title}</h2>
      <p className="sheet-text">{text}</p>
      <form method="dialog" className="app-info-actions">
        <button className="ghost" autoFocus>
          Cancel
        </button>
        <button type="button" className="danger" onClick={onConfirm}>
          {action}
        </button>
      </form>
    </dialog>
  );
}

/** "Open by URL": an app a server hosts, with a Web App Manifest (decision 17). */
export function OpenUrlSheet({ onClose, onOpen }: { onClose: () => void; onOpen: (url: string) => Promise<void> }) {
  const sheet = useSheet(onClose);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <dialog {...sheet} className="app-info sheet open-url" aria-labelledby="open-url-title">
      <h2 id="open-url-title">Open by URL</h2>
      <p className="sheet-text">An app its server hosts, with a web app manifest. It runs in its own sandbox, like any app.</p>
      <form
        className="picker-new"
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          onOpen(url).then(
            () => sheet.ref.current?.close(),
            (err: unknown) => {
              setError(err instanceof Error ? err.message : String(err));
              setBusy(false);
            },
          );
        }}
      >
        <input
          type="text"
          inputMode="url"
          autoFocus
          aria-label="App URL"
          placeholder="https://example.com/app/"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="url"
        />
        <button disabled={busy || !url.trim()}>{busy ? "Opening…" : "Open"}</button>
      </form>
      {error && (
        <p className="error sheet-error" role="alert">
          {error}
        </p>
      )}
    </dialog>
  );
}
