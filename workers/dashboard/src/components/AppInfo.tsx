import { useState } from "react";
import { AppIcon } from "./AppIcon";
import { useSheet } from "./HomeSheets";
import { ago } from "appos-ui/ago";
import { appFileName, bundleless, downloadApp, publisherLabel, sourceLabel, type AppSummary } from "../lib/apps";
import { fileLocation, type HomeFile } from "../lib/files";
import { getApp, type InstalledApp } from "../lib/apps";
import { setOpenWeb } from "../lib/open-web";
import { setStorage } from "../lib/storage";
import { gb } from "../../../cloud/blobs";
import { sandboxOrigin } from "../lib/sandbox";
import { runsOn } from "../lib/origins";
import { releaseLabel } from "../lib/swbn/release";
import { GrantList, useGrants } from "../pages/Settings";
import type { UpdateMode } from "../lib/swbn/updates";
import { heritageLine, type FramePermission } from "../lib/swbn/manifest";
import {
  channelOptions,
  checkForUpdate,
  currentChannel,
  feedUrl,
  installUpdate,
  setChannel,
  setUpdateMode,
  takesUpdates,
  updateMode,
  updateStatus,
} from "../lib/updates";

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** A file's line under its name: where it is stored, its size when known, and when it was last opened. */
function fileMeta(f: Pick<HomeFile, "host" | "role" | "liveFile" | "workspace" | "size" | "at">): string {
  return [fileLocation(f), f.size !== undefined && formatSize(f.size), f.at !== undefined && ago(f.at)].filter(Boolean).join(" · ");
}

/**
 * A row under a file its owner can undo something on here: what is on now (`on`), and one button that runs `undo` on
 * the file's LiveWorker. Gone once it ran; its error replaces the words.
 */
function OwnerRow({ app, file, on, button, label, failed, undo }: {
  app: AppSummary;
  file: HomeFile;
  on: string;
  button: string;
  label: string;
  failed: string;
  undo: (full: InstalledApp, liveWorker: string) => Promise<unknown>;
}) {
  const [state, setState] = useState<{ busy?: true; done?: true; error?: string }>({});
  if (state.done) return null;
  const run = async () => {
    setState({ busy: true });
    try {
      const full = await getApp(app.id);
      if (!full || !file.liveWorker) throw new Error("This app isn't on this device.");
      await undo(full, file.liveWorker);
      setState({ done: true });
    } catch (e) {
      setState({ error: e instanceof Error ? e.message : String(e) });
    }
  };
  return (
    <div className="file-open-web">
      <span>{state.error === undefined ? on : `${failed}: ${state.error}`}</span>
      <button type="button" className="ghost" disabled={state.busy} onClick={() => void run()} aria-label={label}>
        {button}
      </button>
    </div>
  );
}

/** App info's Files: what Home's file list was, per app. */
interface AppFilesProps {
  files: HomeFile[];
  onOpen: (f: HomeFile) => void;
  onNew: () => void;
}

export function AppInfo({ app, onClose, files }: { app: AppSummary; onClose: () => void; files: AppFilesProps }) {
  const sheet = useSheet(onClose);
  const origin = sandboxOrigin(runsOn(app));
  const publisher = publisherLabel(app);
  const identity = app.sandbox?.identity;
  const heritage = heritageLine(app.heritage ?? app.manifest?.heritage);
  return (
    <dialog {...sheet} className="app-info" aria-labelledby="app-info-title">
      <div className="app-info-head">
        <AppIcon name={app.name} icon={app.icon} appKey={app.key} />
        <div>
          <h2 id="app-info-title">{app.name}</h2>
          <p className={`app-publisher${publisher.verified ? " verified" : ""}`}>{publisher.text}</p>
          {/* A fork's credit (appos.heritage): what its own manifest says, so never with a check mark. */}
          {heritage && <p className="app-publisher" data-heritage>{heritage}</p>}
        </div>
      </div>
      {publisher.unsigned && (
        <p className="notice">
          No publisher signature. appOS signed it on this device so it can run in its own sandbox.
        </p>
      )}
      {app.problem && (
        <p className="error app-info-problem" role="alert">
          {app.problem}
        </p>
      )}
      {identity?.keysChanged && (
        <p className="notice" role="status">
          Keys changed: {app.bundleId} now lists different signing keys than when you installed it.
        </p>
      )}
      <dl>
        <dt>Source</dt>
        <dd>
          <code>{sourceLabel(app)}</code>
        </dd>
        {!bundleless(app) && (
          <>
            <dt>Size</dt>
            <dd>{formatSize(app.size)}</dd>
          </>
        )}
        {app.bundleUrl && (
          <>
            <dt>Served by</dt>
            <dd title={app.bundleUrl}>{new URL(app.bundleUrl).host}, read as it runs; what ran is kept for offline</dd>
          </>
        )}
        <dt>Added</dt>
        <dd>{new Date(app.addedAt).toLocaleString()}</dd>
        {(app.version || app.build !== undefined) && (
          <>
            <dt>Version</dt>
            <dd>{releaseLabel(app)}</dd>
          </>
        )}
        <dt>{app.remote ? "URL" : "DID"}</dt>
        <dd>
          <code title={`Origin: ${origin}`} data-origin={origin}>
            {app.bundleId}
          </code>
        </dd>
      </dl>
      <AppFiles app={app} {...files} />
      {takesUpdates(app) && <AppUpdates app={app} />}
      <AppPermissions did={app.bundleId} name={app.name} declared={app.permissions} network={app.network} />
      <form method="dialog" className="app-info-actions">
        {app.remote ? (
          <span />
        ) : (
          <button type="button" className="ghost" title={appFileName(app)} onClick={() => void downloadApp(app.id)}>
            Download
          </button>
        )}
        <button className="ghost">Done</button>
      </form>
    </dialog>
  );
}

/** The app's files on this device and every host, newest first: where each is stored, and Open. */
function AppFiles({ app, files, onOpen, onNew }: { app: AppSummary } & AppFilesProps) {
  return (
    <section className="app-updates app-files" aria-label="Files">
      <div className="app-files-head">
        <h3>Files</h3>
        <button type="button" className="ghost" onClick={onNew}>
          New
        </button>
      </div>
      {files.length === 0 ? (
        <p className="app-files-empty">No files yet.</p>
      ) : (
        <ul className="file-list" aria-label={`${app.name} files`}>
          {files.map((f) => (
            <li key={f.key} data-host={f.host}>
              <button type="button" className="file-open" onClick={() => onOpen(f)}>
                <span className="file-title">{f.title}</span>
                <span className="file-meta">{fileMeta(f)}</span>
              </button>
              {f.openWeb && f.role === "owner" && (
                <OwnerRow app={app} file={f} on="Open to the web" button="Close" label={`Close ${f.title} to the web`} failed="Couldn't close it" undo={(full, id) => setOpenWeb(full, id, false)} />
              )}
              {/* More room for its files: taking it back deletes nothing; the app can't add more until it is under 1 GB again. */}
              {f.storage !== undefined && f.role === "owner" && (
                <OwnerRow app={app} file={f} on={`Room for ${gb(f.storage)} of files`} button="Take back" label={`Take back ${f.title}'s extra room`} failed="Couldn't take it back" undo={(full, id) => setStorage(full, id, 0)} />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** What the app may use beyond its sandbox (src/lib/permissions.ts), when it ever asked. */
function AppPermissions({ did, name, declared, network }: { did: string; name: string; declared?: FramePermission[]; network?: AppSummary["network"] }) {
  const grants = useGrants()[did];
  const reaches = network === "public" || !!network?.length;
  if (!grants && !declared?.length && !reaches) return null;
  return (
    <section className="app-updates" aria-label="Permissions">
      <h3>Permissions</h3>
      {grants && <GrantList did={did} appName={name} grants={grants} />}
      {declared?.length ? (
        <ul className="grant-list" aria-label="Declared by the app">
          {declared.map((p) => (
            <li key={p}>
              <span>{DECLARED[p].label}</span>
              <span className="settings-hint">{DECLARED[p].detail}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {reaches ? (
        <ul className="grant-list" aria-label="Internet">
          <li>
            <span>{network === "public" ? "Any public website" : "Websites"}</span>
            <span className="settings-hint">{networkDetail(network)}</span>
          </li>
        </ul>
      ) : null}
    </section>
  );
}

/** appos.network as App info says it: what the app's backend may reach in the cloud (workers/cloud/egress.ts). */
function networkDetail(network: "public" | string[]): string {
  return network === "public"
    ? "Declared by the app. Its backend can reach any public website over https, never a private network or appOS itself."
    : `Declared by the app. Its backend can reach ${network.join(", ")} over https.`;
}

/** appos.permissions as App info shows them: the app declares them, and the browser asks before the first use, after appOS's own prompt (ASKED_FRAME_PERMISSIONS: the clipboard and the local network). */
const DECLARED: Record<FramePermission, { label: string; detail: string }> = {
  "local-network": { label: "Local network", detail: "Declared by the app. appOS asks you as it first opens, then your browser asks before it first reaches a device on your network." },
  "clipboard-read": { label: "Clipboard", detail: "Declared by the app. appOS asks you when the app first needs it, then your browser asks before it first reads what you copied." },
};

const MODE_LABELS: Record<UpdateMode, string> = {
  auto: "Automatic",
  ask: "Ask first",
  off: "Off",
};

/** App info's Updates section, for apps that name an update manifest. */
function AppUpdates({ app }: { app: AppSummary }) {
  const [busy, setBusy] = useState(false);
  const u = app.updates;
  const run = (fn: () => Promise<unknown>) => {
    setBusy(true);
    void fn().finally(() => setBusy(false));
  };
  return (
    <section className="app-updates" aria-label="Updates">
      <h3>Updates</h3>
      <label className="app-updates-mode">
        Install updates
        <select
          value={updateMode(app)}
          onChange={(e) => void setUpdateMode(app.id, e.target.value as UpdateMode)}
        >
          {(Object.keys(MODE_LABELS) as UpdateMode[]).map((m) => (
            <option key={m} value={m}>
              {MODE_LABELS[m]}
            </option>
          ))}
        </select>
      </label>
      <ChannelPicker app={app} run={run} busy={busy} />
      <p
        className={`app-updates-status${u?.lastError && !u.available && !u.pending ? " error" : ""}`}
        role="status"
      >
        {updateStatus(app)}
      </p>
      {u?.updated && (
        <p className="app-updates-last">
          Updated to {releaseLabel(u.updated)}
          {u.updated.from || u.updated.fromBuild !== undefined
            ? ` from ${releaseLabel({ version: u.updated.from, build: u.updated.fromBuild })}`
            : ""}{" "}
          on {new Date(u.updated.at).toLocaleString()}.
        </p>
      )}
      <div className="app-updates-actions">
        {u?.available && (
          <button disabled={busy} onClick={() => run(() => installUpdate(app.id))}>
            Update to {releaseLabel(u.available)}
          </button>
        )}
        <button
          className="ghost"
          disabled={busy}
          onClick={() => run(() => checkForUpdate(app.id, { manual: true }))}
        >
          {busy ? "Checking…" : "Check for updates"}
        </button>
      </div>
      <p className="app-updates-url">
        From <code>{feedUrl(app)}</code>
      </p>
    </section>
  );
}

const CUSTOM = "custom";

/**
 * The channel picker: the channels the manifest declares (stable is
 * appos.update), plus "Custom feed URL…" for development. Every feed goes
 * through the same URL rules and install checks.
 */
function ChannelPicker({ app, run, busy }: { app: AppSummary; run: (fn: () => Promise<unknown>) => void; busy: boolean }) {
  const options = channelOptions(app);
  const selected = currentChannel(app);
  const [editing, setEditing] = useState(false);
  const [url, setUrl] = useState(app.updates?.customFeed ?? "");
  const showUrl = editing || selected === CUSTOM;
  return (
    <>
      <label className="app-updates-mode">
        Channel
        <select
          value={editing ? CUSTOM : selected}
          disabled={busy}
          onChange={(e) => {
            const value = e.target.value;
            if (value === CUSTOM) {
              setEditing(true);
              return;
            }
            setEditing(false);
            run(() => setChannel(app.id, { channel: value }));
          }}
        >
          {options.map((o) => (
            <option key={o.name} value={o.name}>
              {o.name[0].toUpperCase() + o.name.slice(1)}
            </option>
          ))}
          <option value={CUSTOM}>Custom feed URL…</option>
        </select>
      </label>
      {showUrl && (
        <form
          className="app-updates-feed"
          onSubmit={(e) => {
            e.preventDefault();
            setEditing(false);
            run(() => setChannel(app.id, { customFeed: url }));
          }}
        >
          <input
            type="url"
            aria-label="Feed URL"
            placeholder="https://example.com/app/updates.json"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            required
          />
          <button className="ghost" disabled={busy}>
            Use feed
          </button>
        </form>
      )}
    </>
  );
}
