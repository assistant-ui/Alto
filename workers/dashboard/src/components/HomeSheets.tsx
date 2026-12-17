// Home's app grid, list and sheets. Shared dialogs live in Dialog.tsx.
import { useEffect, useRef, useState } from "react";
import { Dialog } from "./Dialog";
import { AppIcon } from "./AppIcon";
import { Icon } from "./Icon";
import { Skeleton } from "./SkeletonReveal";
import { listApps } from "../lib/apps";
import { listAllLiveWorkers, purgeFile, restoreFile, trashFiles, type TrashFile } from "../lib/files";
import { daysLeft, TRASH_DAYS } from "../lib/live-workers/model";

/** One app on Home: its icon and name, opened by a click; its menu by a right-click or a long press. */
export interface AppsItem {
  key: string;
  name: string;
  icon?: string;
  appKey: string;
  /** Its state in a word, as a badge on its icon and before its line in the list: "Draft", "Opening…". */
  status?: string;
  /** A store app: in your apps already (a check) or not yet (a plus). */
  added?: boolean;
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

/** What a screen reader hears after an app's name: its waiting update, or whether a store app is in your apps. */
const note = (a: AppsItem) => (a.update ? "Update available" : a.added === undefined ? undefined : a.added ? "Added" : "Not added");

/** A store app's mark: a check once it is in your apps, a plus until then. */
function AddedMark({ added, size }: { added?: boolean; size: number }) {
  if (added === undefined) return null;
  return (
    <span className="added-mark" aria-hidden>
      <Icon name={added ? "tick-02" : "add-01"} size={size} />
    </span>
  );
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
          <button type="button" className="app-icon" aria-description={note(a)} {...openHandlers(a, longPress)}>
            <AppIcon name={a.name} icon={a.icon} appKey={a.appKey} />
            <AddedMark added={a.added} size={12} />
            {a.update && <span className="update-badge" aria-hidden="true" title={`Update available: ${a.update}`} />}
            <span className="app-label">{a.name}</span>
            {a.status && <span className="status-badge">{a.status}</span>}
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
          <button type="button" className="app-row-open" aria-description={note(a)} {...openHandlers(a, longPress)}>
            <span className="app-row-media">
              <AppIcon name={a.name} icon={a.icon} appKey={a.appKey} />
            </span>
            <span className="app-row-text">
              <span className="app-row-title">{a.name}</span>
              {(a.update || a.status || a.description) && (
                <span className={a.update ? "app-row-desc update" : "app-row-desc"}>
                  {a.update ? `Update available: ${a.update}` : [a.status, a.description].filter(Boolean).join(" · ")}
                </span>
              )}
            </span>
            <AddedMark added={a.added} size={18} />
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
              <Icon name="more-horizontal" size={18} />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The All tab groups apps under collapsible headings. A dedicated tab already names its list. */
export function AppSection({ label, heading = true, items, view }: {
  label: string;
  heading?: boolean;
  items: AppsItem[];
  view: "list" | "grid";
}) {
  const [collapsed, setCollapsed] = useState(false);
  return (
    <section className="app-section">
      {heading && (
        <h3>
          <button type="button" aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
            {label}
            <Icon name="arrow-down-01" />
          </button>
        </h3>
      )}
      {(!heading || !collapsed) && (
        <div key={view} className="view-in">
          {view === "grid" ? <AppGrid items={items} label={label} className="home-grid" /> : <AppList items={items} label={label} />}
        </div>
      )}
    </section>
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
  const [error, setError] = useState<string | null>(null);
  const now = Date.now();
  return (
    <Dialog
      className="sheet"
      dismissOnBackdrop
      onClose={onClose}
      focusHeading
      heading="Trash"
      description={<p>Files here are deleted for good after {TRASH_DAYS} days.</p>}
      actions={<button>Done</button>}
    >
      {files.length === 0 ? (
        <p className="sheet-empty">Trash is empty.</p>
      ) : (
        <ul className="trash-files" aria-label="Deleted files">
          {files.map((t) => {
            const left = daysLeft(t.deleted, now);
            return (
              <li key={t.key} data-file={t.key}>
                <AppIcon name={t.app.name} icon={t.app.icon} appKey={t.app.key} />
                <span className="app-row-text">
                  <span className="app-row-title" title={t.title}>{t.title}</span>
                  <span className="app-row-desc">{left === 1 ? "1 day left" : `${left} days left`}</span>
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
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}

/**
 * Are you sure? For deleting data. An onConfirm that answers a promise keeps the dialog up while it runs, its action
 * saying `busy` (else its own name) and nothing else to press, so a slow delete never reads as one that did nothing;
 * the caller closes it when that settles.
 */
export function ConfirmDialog({
  title,
  text,
  action,
  busy,
  onClose,
  onConfirm,
}: {
  title: string;
  text: string;
  action: string;
  busy?: string;
  onClose: () => void;
  onConfirm: () => void | Promise<unknown>;
}) {
  const [running, setRunning] = useState(false);
  return (
    <Dialog
      className="sheet"
      role="alertdialog"
      dismissOnBackdrop={!running}
      onCancel={(e) => running && e.preventDefault()}
      onClose={onClose}
      heading={title}
      description={<p>{text}</p>}
      actions={
        <>
          <button className="ghost" autoFocus disabled={running}>
            Cancel
          </button>
          <button
            type="button"
            className="danger"
            disabled={running}
            aria-busy={running}
            onClick={() => {
              const run = onConfirm();
              if (!run) return;
              setRunning(true);
              void run.finally(() => setRunning(false));
            }}
          >
            {running ? (busy ?? action) : action}
          </button>
        </>
      }
    />
  );
}

/** Open by URL, in Home's Add menu. */
export function AddAppSheet({ onClose, onSubmit }: {
  onClose: () => void;
  onSubmit: (value: string) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState("");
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
    <Dialog
      ref={dialog}
      className="sheet"
      dismissOnBackdrop
      onClose={onClose}
      heading="Open by URL"
      description={<p>A web app hosted on its own server, with a web app manifest. It runs in its own sandbox, like any app.</p>}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (busy || !value.trim()) return;
          setBusy(true);
          setError(null);
          onSubmit(value.trim()).then(
            () => dialog.current?.close(),
            (err: unknown) => fail(err instanceof Error ? err.message : String(err)),
          );
        }}
      >
        <label ref={field} className="app-field" data-invalid={error ? "" : undefined}>
          <Icon name="link-01" />
          <input
            type="text"
            inputMode="url"
            autoFocus
            aria-label="App URL"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "app-field-error" : undefined}
            placeholder="https://example.com/app/"
            value={value}
            readOnly={busy}
            onChange={(e) => {
              setValue(e.target.value);
              setError(null);
            }}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="url"
          />
        </label>
        {error && (
          <p id="app-field-error" className="app-field-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="ghost" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button disabled={busy || !value.trim()}>{busy ? "Opening…" : "Open"}</button>
        </div>
      </form>
    </Dialog>
  );
}

/**
 * Home's Trash, wherever it opens (Home's dock, Developer's sidebar): the sheet, Restore, and Delete now after its
 * question. `files`: the page's own list of them, read again after each change through `onChanged`; without it, Trash
 * lists them itself while it shows.
 */
export function Trash({ files, onClose, onChanged, onError }: { files?: TrashFile[]; onClose: () => void; onChanged?: () => void; onError: (e: unknown) => void }) {
  const [listed, setListed] = useState<TrashFile[]>([]);
  const [purging, setPurging] = useState<TrashFile | null>(null);
  const [relist, setRelist] = useState(0);
  useEffect(() => {
    if (files) return;
    let stale = false;
    void Promise.all([listApps(), listAllLiveWorkers()]).then(
      ([apps, m]) => !stale && setListed(trashFiles(apps, m.trash, m.trashElsewhere)),
      () => {},
    );
    return () => {
      stale = true;
    };
  }, [files, relist]);
  const changed = () => {
    setRelist((n) => n + 1);
    onChanged?.();
  };
  return purging ? (
    <ConfirmDialog
      key={purging.key}
      title={`Delete ${purging.title} now?`}
      text="It's deleted for good, for everyone who had access. This can't be undone."
      action="Delete now"
      onClose={() => setPurging(null)}
      onConfirm={() => {
        setPurging(null);
        void purgeFile(purging).then(changed, onError);
      }}
    />
  ) : (
    <TrashSheet files={files ?? listed} onClose={onClose} onRestore={(t) => restoreFile(t).then(changed)} onPurge={setPurging} />
  );
}
