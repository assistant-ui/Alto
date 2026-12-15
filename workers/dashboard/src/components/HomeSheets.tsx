// Home's apps grid and sheets: Trash, built-ins, a confirm dialog and
// Open by URL. Native <dialog>s, styled like App info.
import { useEffect, useRef, useState } from "react";
import { AppIcon } from "./AppIcon";
import { Icon } from "./Icon";
import { Skeleton } from "./SkeletonReveal";
import { type TrashFile } from "../lib/files";
import { daysLeft, TRASH_DAYS } from "../lib/live-workers/model";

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

/** One app on Home: its icon and name, opened by a click; its menu by a right-click or a long press. */
export interface AppsItem {
  key: string;
  name: string;
  icon?: string;
  appKey: string;
  /** "Update available", with a badge. */
  update?: string;
  /** One line under the name, in Home's list (AppList). */
  description?: string;
  open: () => void;
  /** A press that may become a click: starts what opening takes (src/lib/opening.ts). */
  press?: () => void;
  /** The press ended without a click. */
  unpress?: () => void;
  /** Mouse hover intent over the tile. */
  hover?: () => void;
  /** Mouse left the tile without pressing. */
  unhover?: () => void;
  /** The app's menu at (x, y), or under `anchor` (its More button). */
  menu?: (x: number, y: number, anchor?: HTMLElement) => void;
  /** Its menu is open (More's aria-expanded). */
  menuOpen?: boolean;
}

/**
 * A long press on a phone opens a menu, like a right-click: a touch held 500 ms without moving calls `open`, and the
 * click that ends it opens nothing (`swallowClick`, true once).
 */
export function useLongPress() {
  const pressed = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  return {
    swallowClick() {
      const was = pressed.current;
      pressed.current = false;
      return was;
    },
    handlers(open?: (x: number, y: number) => void) {
      const stop = () => window.clearTimeout(timer.current);
      return {
        onPointerDown: (e: React.PointerEvent) => {
          pressed.current = false;
          if (e.pointerType !== "touch" || !open) return;
          const { clientX: x, clientY: y } = e;
          stop();
          timer.current = window.setTimeout(() => {
            pressed.current = true;
            open(x, y);
          }, 500);
        },
        onPointerUp: stop,
        onPointerCancel: stop,
        onPointerMove: (e: React.PointerEvent) => {
          if (e.pointerType === "touch" && (Math.abs(e.movementX) > 4 || Math.abs(e.movementY) > 4)) stop();
        },
      };
    },
  };
}

/**
 * Home's apps, and its dock (`label` "Dock"). Opening an app goes into it, or to its start page for a file-based
 * app (src/lib/files.ts, openApp).
 */
export function AppGrid({ items, className = "", label = "Apps" }: { items: AppsItem[]; className?: string; label?: string }) {
  const longPress = useLongPress();
  return (
    <ul className={`app-grid ${className}`.trim()} aria-label={label}>
      {items.map((a) => (
        <li key={a.key}>
          <button type="button" className="app-icon" aria-description={a.update ? "Update available" : undefined} {...openHandlers(a, longPress)}>
            <AppIcon name={a.name} icon={a.icon} appKey={a.appKey} />
            {a.update && <span className="update-badge" aria-hidden="true" title={`Update available: ${a.update}`} />}
            <span className="app-label">{a.name}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * Home's apps as list rows (the design system's ListRow): the icon in a 36px outlined tile, the name, one line under
 * it, and More for the app's menu. Two columns where there is room.
 */
export function AppList({ items, label = "Apps" }: { items: AppsItem[]; label?: string }) {
  const longPress = useLongPress();
  return (
    <ul className="app-list" aria-label={label}>
      {items.map((a) => (
        <li key={a.key} className="app-row">
          <button type="button" className="app-row-open" aria-description={a.update ? "Update available" : undefined} {...openHandlers(a, longPress)}>
            <span className="app-row-media">
              <AppIcon name={a.name} icon={a.icon} appKey={a.appKey} />
            </span>
            <span className="app-row-text">
              <span className="app-row-title">{a.name}</span>
              {(a.update || a.description) && (
                <span className={a.update ? "app-row-desc update" : "app-row-desc"}>{a.update ? `Update available: ${a.update}` : a.description}</span>
              )}
            </span>
          </button>
          {a.menu && (
            <button
              type="button"
              className="app-row-more"
              aria-label={`More for ${a.name}`}
              aria-haspopup="menu"
              aria-expanded={Boolean(a.menuOpen)}
              onClick={(e) => a.menu!(0, 0, e.currentTarget)}
            >
              <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden>
                <circle cx="4" cy="9" r="1.4" fill="currentColor" />
                <circle cx="9" cy="9" r="1.4" fill="currentColor" />
                <circle cx="14" cy="9" r="1.4" fill="currentColor" />
              </svg>
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Home's apps while they load: placeholders in the shape of the list's rows, or of the grid's icons and names. */
export function AppsSkeleton({ view }: { view: "list" | "grid" }) {
  const widths = [72, 96, 64, 88, 80, 104];
  return view === "grid" ? (
    <ul className="app-grid home-grid">
      {[...widths, 72, 88].map((w, i) => (
        <li key={i} className="app-icon">
          <Skeleton width="var(--icon)" height="var(--icon)" radius="22.5%" />
          <Skeleton width={w * 0.6} />
        </li>
      ))}
    </ul>
  ) : (
    <ul className="app-list">
      {widths.map((w, i) => (
        <li key={i} className="app-row">
          <Skeleton width={36} height={36} radius={10} />
          <span className="app-row-text skeleton-lines">
            <Skeleton width={w} />
            <Skeleton width={w + 80} />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** An app's open, menu (right-click, long press) and warm-up (press, hover) on whatever opens it. */
function openHandlers(a: AppsItem, longPress: ReturnType<typeof useLongPress>) {
  const lp = longPress.handlers(a.menu);
  return {
    onClick: (e: React.MouseEvent) => {
      if (longPress.swallowClick()) return e.preventDefault();
      a.open();
    },
    onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
      if (!a.menu) return;
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect();
      a.menu(e.clientX || r.left + r.width / 2, e.clientY || r.bottom);
    },
    onPointerMove: (e: React.PointerEvent) => {
      lp.onPointerMove(e);
      if (e.pointerType === "mouse" && e.buttons === 0) a.hover?.();
    },
    onPointerLeave: (e: React.PointerEvent) => {
      if (e.pointerType === "mouse" && e.buttons === 0) a.unhover?.();
    },
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button === 0) a.press?.();
      lp.onPointerDown(e);
    },
    onPointerUp: lp.onPointerUp,
    onPointerCancel: () => {
      lp.onPointerCancel();
      a.unhover?.();
      a.unpress?.();
    },
  };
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
      <p className="sheet-text">Files here are deleted for good after {TRASH_DAYS} days.</p>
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

/** "Open by URL" (Home's Add menu, src/pages/Dashboard.tsx): an app a server hosts, with a Web App Manifest. */
export function OpenUrlSheet({ onClose, onOpen }: { onClose: () => void; onOpen: (url: string) => Promise<void> }) {
  const sheet = useSheet(onClose);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The design system's TextField: a failed try shakes the field once, turns its edge red and slides the message in
  // under it. The next keystroke clears it.
  const field = useRef<HTMLLabelElement>(null);
  const fail = (message: string) => {
    setError(message);
    setBusy(false);
    const el = field.current;
    if (!el) return;
    el.classList.remove("shaking");
    void el.offsetWidth;
    el.classList.add("shaking");
    el.querySelector("input")?.focus();
  };
  return (
    <dialog {...sheet} className="app-info sheet open-url" aria-labelledby="open-url-title">
      <h2 id="open-url-title">Open by URL</h2>
      <p className="sheet-text">An app its server hosts, with a web app manifest. It runs in its own sandbox, like any app.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          onOpen(url).then(
            () => sheet.ref.current?.close(),
            (err: unknown) => fail(err instanceof Error ? err.message : String(err)),
          );
        }}
      >
        <label ref={field} className="url-field" data-invalid={error ? "" : undefined}>
          <Icon name="link-01" />
          <input
            type="text"
            inputMode="url"
            autoFocus
            aria-label="App URL"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "open-url-error" : undefined}
            placeholder="https://example.com/app/"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setError(null);
            }}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="url"
          />
        </label>
        {error && (
          <p id="open-url-error" className="url-field-error" role="alert">
            {error}
          </p>
        )}
        <div className="open-url-actions">
          <button type="button" className="ghost" onClick={() => sheet.ref.current?.close()}>
            Cancel
          </button>
          <button disabled={busy || !url.trim()}>{busy ? "Opening…" : "Open"}</button>
        </div>
      </form>
    </dialog>
  );
}
