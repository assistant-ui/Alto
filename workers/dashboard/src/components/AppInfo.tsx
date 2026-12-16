import { createContext, useContext, useEffect, useId, useState, type ReactNode } from "react";
import { AppIcon } from "./AppIcon";
import { Icon, type IconName } from "./Icon";
import { Dialog } from "./Dialog";
import { Popover } from "./Popover";
import { ago } from "appos-ui/ago";
import { appFileName, bundleless, downloadApp, setPinned, sourceLabel, type AppSummary } from "../lib/apps";
import { publisherLabel } from "../lib/publisher";
import { pinnableKey, pinOf } from "../lib/app-source";
import { parseDid } from "../lib/swbn/identity";
import { fileLocation, type HomeFile } from "../lib/files";
import { getApp, type InstalledApp } from "../lib/apps";
import { setOpenWeb } from "../lib/open-web";
import { setStorage } from "../lib/storage";
import { gb } from "../../../cloud/blobs";
import { sandboxOrigin } from "../lib/sandbox";
import { appManifest } from "../lib/hosted";
import { runsOn } from "../lib/origins";
import { releaseLabel } from "../lib/swbn/release";
import { GrantList, useGrants } from "./Settings";
import { backendApp, mcpListing, type McpEvent, type McpTool } from "../lib/backend";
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
    <div className="info-row">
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

function Row({ icon, label, children }: { icon: IconName; label: string; children: ReactNode }) {
  return (
    <div className="info-row">
      <dt>
        <Icon name={icon} />
        {label}
      </dt>
      <dd>{children}</dd>
    </div>
  );
}

/** Which section is open: one at a time, or none. */
const OpenSection = createContext<[string | null, (title: string | null) => void]>([null, () => {}]);

/** The heading toggles its rows. Its action stays available even when the section is closed. */
function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  const [shown, show] = useContext(OpenSection);
  const open = shown === title;
  const id = useId();
  return (
    <section aria-label={title}>
      <div className="info-head">
        <h3>
          <button type="button" className="info-toggle" aria-expanded={open} aria-controls={id} onClick={() => show(open ? null : title)}>
            {title}
            <Icon name="arrow-down-01" />
          </button>
        </h3>
        {action}
      </div>
      <div id={id} className="info-body" inert={!open}>
        {children}
      </div>
    </section>
  );
}

export function AppInfo({ app, onClose, files }: { app: AppSummary; onClose: () => void; files: AppFilesProps }) {
  const origin = sandboxOrigin(runsOn(app));
  const publisher = publisherLabel(app);
  const heritage = heritageLine(app.heritage ?? app.manifest?.heritage);
  const added = new Date(app.addedAt);
  const source = sourceLabel(app);
  const identity = app.remote ? "URL" : "DID";
  const openSection = useState<string | null>("Details");
  return (
    <Dialog
      className="app-about"
      onClose={onClose}
      dismissOnBackdrop
      focusHeading
      heading={app.name}
      icon={<AppIcon name={app.name} icon={app.icon} appKey={app.key} />}
      description={
        <>
          <p>{publisher.text}</p>
          {/* A fork's credit comes from its own manifest, so never give it a check mark. */}
          {heritage && <p data-heritage>{heritage}</p>}
        </>
      }
      actions={
        <>
          <button className="ghost">Done</button>
          {!app.remote && (
            <button type="button" title={appFileName(app)} onClick={() => void downloadApp(app.id)}>
              <Icon name="download-01" />
              Download
            </button>
          )}
        </>
      }
    >
      {publisher.unsigned && (
        <p className="notice">No publisher signature. appOS signed it on this device so it can run in its own sandbox.</p>
      )}
      {app.problem && (
        <p className="error" role="alert">
          {app.problem}
        </p>
      )}
      <OpenSection.Provider value={openSection}>
        <Section title="Details">
          <dl className="info-card">
            {(app.version || app.build !== undefined) && (
              <Row icon="tag-01" label="Version">{releaseLabel(app)}</Row>
            )}
            {!bundleless(app) && <Row icon="hard-drive" label="Size">{formatSize(app.size)}</Row>}
            <Row icon="calendar-03" label="Added">
              <time dateTime={added.toISOString()} title={added.toLocaleString()}>
                {added.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
              </time>
            </Row>
            {app.bundleUrl && (
              <Row icon="server-stack-01" label="Served by">
                <span title={app.bundleUrl}>{new URL(app.bundleUrl).host}</span>
                <span>Loaded as needed and kept for offline use.</span>
              </Row>
            )}
            {source !== app.bundleId && <Row icon="package" label="Source"><span title={source}>{source}</span></Row>}
            <Row icon={app.remote ? "link-01" : "finger-print"} label={source === app.bundleId ? `Source ${identity}` : identity}>
              <code title={`Origin: ${origin}`} data-origin={origin}>
                {app.bundleId}
              </code>
            </Row>
          </dl>
          <AppPin app={app} />
        </Section>
        <AppFiles app={app} {...files} />
        {takesUpdates(app) && <AppUpdates app={app} />}
        <AppAgentSurface app={app} files={files.files} />
        <AppPermissions did={app.bundleId} name={app.name} declared={app.permissions} network={app.network} />
      </OpenSection.Provider>
    </Dialog>
  );
}

/**
 * Whose builds the app takes (src/lib/app-source.ts): any key its DID lists, or, pinned, only the key that signed the
 * build here. Offered for a did:web or did:plc app once its origin verified it.
 */
function AppPin({ app }: { app: AppSummary }) {
  const pin = pinOf(app.source);
  if (!pin && !pinnableKey(app)) return null;
  const did = parseDid(app.bundleId);
  const who = did?.method === "web" ? did.host : app.bundleId;
  return (
    <div className="info-card">
      <div className="info-row" data-pinned={pin ? "" : undefined}>
        <span>
          {pin
            ? `Pinned to one key: only builds it signed are installed. If ${who} stops listing the key, the app stops opening.`
            : `Follows ${who}: builds signed by any key it lists are installed.`}
        </span>
        <button
          type="button"
          className="ghost"
          onClick={() => void setPinned(app.id, !pin).then(() => (pin && takesUpdates(app) ? checkForUpdate(app.id) : undefined))}
        >
          {pin ? `Follow ${who}` : "Pin to this key"}
        </button>
      </div>
    </div>
  );
}

/** The app's files on this device and every host, newest first: where each is stored, and Open. */
function AppFiles({ app, files, onOpen, onNew }: { app: AppSummary } & AppFilesProps) {
  return (
    <Section
      title="Files"
      action={
        <button type="button" className="ghost" onClick={onNew}>
          <Icon name="add-01" size={14} />
          New
        </button>
      }
    >
      <div className="info-card">
        {files.length === 0 ? (
          <p className="info-row">No files yet.</p>
        ) : (
          <ul className="app-files" aria-label={`${app.name} files`}>
            {files.map((f) => (
              <li key={f.key} data-host={f.host}>
                <button type="button" className="app-row-open" onClick={() => onOpen(f)}>
                  <span className="app-row-media"><Icon name="file-01" size={18} /></span>
                  <span className="app-row-text">
                    <span className="app-row-title" title={f.title}>{f.title}</span>
                    <span className="app-row-desc">{fileMeta(f)}</span>
                  </span>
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
      </div>
    </Section>
  );
}

const AGENT_SURFACE = "Tools and events";

/** A JSON Schema's top-level shape in a line: its properties, `?` on the optional ones; `none` when it has none. */
function schemaLine(schema: unknown, none: string): string {
  const s = schema as { type?: unknown; properties?: Record<string, { type?: unknown }>; required?: string[] } | undefined;
  const props = Object.entries(s?.properties ?? {});
  if (!props.length) return s?.type && s.type !== "object" ? [s.type].flat().join(" | ") : none;
  const required = new Set(s?.required ?? []);
  return props.map(([k, v]) => `${k}${required.has(k) ? "" : "?"}${v?.type ? `: ${[v.type].flat().join(" | ")}` : ""}`).join(", ");
}

/** A schema, folded: its shape in a line, and the whole JSON Schema when opened. */
function SchemaFold({ label, schema, none }: { label: string; schema: unknown; none: string }) {
  return (
    <details className="info-schema">
      <summary>
        <Icon name="arrow-down-01" size={14} />
        <span>{label}</span>
        <code>{schemaLine(schema, none)}</code>
      </summary>
      <pre>{JSON.stringify(schema, null, 2)}</pre>
    </details>
  );
}

type Listing = { tools: McpTool[]; events: McpEvent[] } | { error: string };

/** Whether the app's build declares appos.mcp: each of its files serves agents tools and events at /mcp. */
const servesMcp = (app: InstalledApp): boolean => appManifest(app).mcp === true;

/**
 * What the app offers agents (appos.mcp): each file's MCP server's tools, with their input schemas, and the events it
 * emits, with their payloads. Nothing declares them outside the app's code, so they are read from one of its files'
 * servers (tools/list, events/list) once the section opens, which starts that file. Read-only: nothing is called.
 */
function AppAgentSurface({ app, files }: { app: AppSummary; files: HomeFile[] }) {
  const [shown] = useContext(OpenSection);
  const open = shown === AGENT_SURFACE;
  // appos.mcp is in the build's manifest, which App info's summary doesn't carry: the app, once it is known to serve.
  const [full, setFull] = useState<InstalledApp | null>();
  useEffect(() => {
    let gone = false;
    void getApp(app.id).then(
      (a) => !gone && setFull(a && servesMcp(a) ? a : null),
      () => !gone && setFull(null),
    );
    return () => {
      gone = true;
    };
  }, [app.id, app.bundleHash, app.version, app.build]);
  const live = files.filter((f) => f.liveWorker && !f.workspace);
  const [picked, pick] = useState<string>();
  const file = live.find((f) => f.key === picked) ?? live.find((f) => f.role === "owner") ?? live[0];
  const [listings, setListings] = useState<Record<string, Listing>>({});
  const listing = file && listings[file.key];
  useEffect(() => {
    if (!open || !full || !file?.liveWorker || listing) return;
    const id = file.liveWorker;
    const key = file.key;
    let gone = false;
    void mcpListing(backendApp(full), id).then(
      (out) => !gone && setListings((l) => ({ ...l, [key]: out })),
      (e: unknown) => !gone && setListings((l) => ({ ...l, [key]: { error: e instanceof Error ? e.message : String(e) } })),
    );
    return () => {
      gone = true;
    };
  }, [open, full, file?.key, file?.liveWorker, listing]);
  if (!full) return null;
  return (
    <Section title={AGENT_SURFACE}>
      <div className="info-card">
        {!file ? (
          <p className="info-row">Each of {app.name}'s files serves tools and events to agents. Make a file to see them.</p>
        ) : (
          <>
            {live.length > 1 ? (
              <label className="info-row">
                <span className="info-label">
                  <Icon name="file-01" />
                  From
                </span>
                <select value={file.key} onChange={(e) => pick(e.target.value)}>
                  {live.map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.title}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <dl>
                <Row icon="file-01" label="From">
                  <span title={fileMeta(file)}>{file.title}</span>
                </Row>
              </dl>
            )}
            {!listing ? (
              <p className="info-row" role="status">Reading {file.title}'s tools…</p>
            ) : "error" in listing ? (
              <p className="info-row error" role="alert">Couldn't read them: {listing.error}</p>
            ) : (
              <>
                <h4 className="info-subhead">Tools</h4>
                {listing.tools.length === 0 ? (
                  <p className="info-row">No tools.</p>
                ) : (
                  <ul className="grant-list info-declared info-surface" aria-label="Tools">
                    {listing.tools.map((t) => (
                      <li key={t.name}>
                        <span>
                          <code>{t.name}</code>
                          {t.annotations?.readOnlyHint && <span className="info-tag">Read-only</span>}
                          {t.annotations?.destructiveHint && <span className="info-tag">Destructive</span>}
                        </span>
                        {t.description && <span className="settings-hint">{t.description}</span>}
                        <SchemaFold label="Input" schema={t.inputSchema ?? {}} none="No arguments" />
                      </li>
                    ))}
                  </ul>
                )}
                <h4 className="info-subhead">Events</h4>
                {listing.events.length === 0 ? (
                  <p className="info-row">No events.</p>
                ) : (
                  <ul className="grant-list info-declared info-surface" aria-label="Events">
                    {listing.events.map((e) => (
                      <li key={e.name}>
                        <span>
                          <code>{e.name}</code>
                        </span>
                        {e.description && <span className="settings-hint">{e.description}</span>}
                        <SchemaFold label="Payload" schema={e.payloadSchema ?? {}} none="Nothing" />
                        {Object.keys((e.inputSchema as { properties?: object } | undefined)?.properties ?? {}).length > 0 && (
                          <SchemaFold label="Subscribe with" schema={e.inputSchema} none="No arguments" />
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </>
        )}
      </div>
    </Section>
  );
}

/** What the app may use beyond its sandbox (src/lib/permissions.ts), when it ever asked. */
function AppPermissions({ did, name, declared, network }: { did: string; name: string; declared?: FramePermission[]; network?: AppSummary["network"] }) {
  const grants = useGrants()[did];
  const reaches = network === "public" || !!network?.length;
  if (!grants && !declared?.length && !reaches) return null;
  return (
    <Section title="Permissions">
      <div className="info-card">
        {grants && <GrantList did={did} appName={name} grants={grants} />}
        {declared?.length ? (
          <ul className="grant-list info-declared" aria-label="Declared by the app">
            {declared.map((p) => (
              <li key={p}>
                <span>{DECLARED[p].label}</span>
                <span className="settings-hint">{DECLARED[p].detail}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {reaches ? (
          <ul className="grant-list info-declared" aria-label="Internet">
            <li>
              <span>{network === "public" ? "Any public website" : "Websites"}</span>
              <span className="settings-hint">{networkDetail(network)}</span>
            </li>
          </ul>
        ) : null}
      </div>
    </Section>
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
  const status = updateStatus(app);
  const run = (fn: () => Promise<unknown>) => {
    setBusy(true);
    void fn().finally(() => setBusy(false));
  };
  return (
    <Section
      title="Updates"
      action={
        <Popover
          className="icon-button"
          aria-label="Check for updates"
          aria-busy={busy}
          disabled={busy}
          onClick={() => run(() => checkForUpdate(app.id, { manual: true }))}
          content={
            <div role="status">
              <strong>{busy ? "Checking…" : "Check for updates"}</strong>
              {u?.lastCheck && <p>Last checked {new Date(u.lastCheck).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</p>}
              {!busy && <p>{u?.lastError ? "Check failed." : status ?? (u?.lastCheck ? "Up to date." : "Not checked yet.")}</p>}
            </div>
          }
        >
          <Icon name="refresh" />
        </Popover>
      }
    >
      <div className="info-card">
        <label className="info-row">
          Install updates
          <select value={updateMode(app)} onChange={(e) => void setUpdateMode(app.id, e.target.value as UpdateMode)}>
            {(Object.keys(MODE_LABELS) as UpdateMode[]).map((m) => (
              <option key={m} value={m}>
                {MODE_LABELS[m]}
              </option>
            ))}
          </select>
        </label>
        <ChannelPicker app={app} run={run} busy={busy} />
        <div className="info-row">
          <span>Feed</span>
          <code>{feedUrl(app)}</code>
        </div>
        {(status || u?.updated) && (
          <div className="info-row app-updates-status">
            <div>
              {status && <p className={status === u?.lastError ? "error" : undefined} role="status">{status}</p>}
              {u?.updated && (
                <p>
                  Updated to {releaseLabel(u.updated)}
                  {u.updated.from || u.updated.fromBuild !== undefined
                    ? ` from ${releaseLabel({ version: u.updated.from, build: u.updated.fromBuild })}`
                    : ""}{" "}
                  on {new Date(u.updated.at).toLocaleString()}.
                </p>
              )}
            </div>
            {u?.available && (
              <button className="ghost" disabled={busy} onClick={() => run(() => installUpdate(app.id))}>
                Update to {releaseLabel(u.available)}
              </button>
            )}
          </div>
        )}
      </div>
    </Section>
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
      <label className="info-row">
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
          className="info-row app-updates-feed"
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
