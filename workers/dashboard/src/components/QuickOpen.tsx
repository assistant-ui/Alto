// Quick open (⌘K or Ctrl+K, Layout.tsx): an app, a draft in Dev, a file on this device or any host, or a place in appOS
// (Settings and its panes, accounts, Dev), found by name and opened as Home and appOS's menus open it. Names only (appos-ui/find,
// as the Files app's search), never what's in a file. The tabs along its foot (the design system's CommandPalette's) keep
// it to one kind.
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { findByName } from "appos-ui/find";
import { AppIcon } from "./AppIcon";
import { Dialog } from "./Dialog";
import { listApps, type AppSummary } from "../lib/apps";
import { useStoreAccess } from "../lib/catalog";
import { listDevApps, promotedApp, type DevAppSummary } from "../lib/dev-store";
import { folderNames, hostLabel, loadFileTree, openApp, openHomeFile, type HomeFile, type HostFolder } from "../lib/files";
import { openWhenReady } from "../lib/opening";
import { openSettings, type SettingsPane } from "../lib/sandbox";
import { BUILTIN_APPS, STORE_ID } from "../lib/tab-ids";
import { PRODUCT_NAME } from "../name";

/** The most it lists: enough to pick from; more of the name finds the rest. */
const SHOWN = 50;

const SHELL_ICON = { name: PRODUCT_NAME, icon: "/icons/icon.svg", appKey: "appos" };

/** appOS's own places, as its menus reach them: Settings at each of its panes (components/Settings.tsx), and Dev. */
const PLACES: ({ name: string; meta: string } & Where)[] = [
  { name: "Settings", settings: "ai", meta: PRODUCT_NAME },
  { name: "AI & voice", settings: "ai", meta: "Settings" },
  { name: "Roles", settings: "roles", meta: "Settings" },
  { name: "Connections", settings: "connections", meta: "Settings" },
  { name: "GitHub", settings: "connections", meta: "Settings" },
  { name: "Atmosphere", settings: "connections", meta: "Settings" },
  { name: "App permissions", settings: "permissions", meta: "Settings" },
  { name: "Manage accounts", settings: "accounts", meta: PRODUCT_NAME },
  { name: "Dev", path: "/dev", meta: PRODUCT_NAME },
];

/** The tabs along its foot: everything, or one kind of thing. */
const TABS = ["All", "Apps", "Files", "Drafts", "Settings"] as const;
type Tab = (typeof TABS)[number];
/** One of a kind, for saying there is none. */
const ONE = { Apps: "app", Files: "file", Drafts: "draft", Settings: "setting" } as const;

/** Where a pick goes: a tab (an app's file, or its start page), a page of the shell, or a pane of Settings. */
type Where = { tab: string } | { path: string } | { settings: SettingsPane };

/** One row: its name, what's under it (where a file is, or what kind of thing it is), and where Enter goes. */
type Hit = { key: string; name: string; ext?: string; meta: string; icon: { name: string; icon?: string; appKey: string }; open: () => Promise<Where> };

export function QuickOpen({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const navigate = useNavigate();
  const store = useStoreAccess();
  const [apps, setApps] = useState<AppSummary[] | Error>([]);
  const [drafts, setDrafts] = useState<DevAppSummary[]>([]);
  const [tree, setTree] = useState<{ files: HomeFile[]; folders: HostFolder[] } | Error>();
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<Tab>("All");
  const [picked, setPicked] = useState<string>();
  const [opening, setOpening] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let stale = false;
    // Apps are on this device and come first; files wait on their hosts, and join the list when they're in.
    listApps().then(
      (a) => !stale && setApps(a),
      (e: unknown) => !stale && setApps(e instanceof Error ? e : new Error(String(e))),
    );
    listDevApps().then((d) => !stale && setDrafts(d), () => {});
    loadFileTree().then(
      (t) => !stale && setTree(t),
      (e: unknown) => !stale && setTree(e instanceof Error ? e : new Error(String(e))),
    );
    return () => {
      stale = true;
    };
  }, []);

  const loaded = tree && !(tree instanceof Error) ? tree : undefined;
  // Where a file is: its host, then its folders, so two of one name are told apart.
  const place = (f: HomeFile) => [hostLabel(f.host), ...folderNames(loaded?.folders ?? [], f.folder, f.host)].join(" › ");
  const files: Hit[] = (loaded?.files ?? []).map((f) => ({
    key: `file:${f.key}`,
    name: f.title,
    ext: f.app.extension,
    meta: place(f),
    icon: { name: f.app.name, icon: f.app.icon, appKey: f.app.key },
    open: async () => ({ tab: await openHomeFile(f) }),
  }));
  // A dev app put on the home screen is that app there (an App hit), not a draft, as Home and Developer count it.
  const installed = new Set((apps instanceof Error ? [] : apps).map((a) => a.id));
  const unpromoted = drafts.filter((d) => !promotedApp(d, installed));
  const kinds: Record<Exclude<Tab, "All">, Hit[]> = {
    Apps: [
      ...(apps instanceof Error ? [] : apps).map((a): Hit => ({ key: `app:${a.id}`, name: a.name, meta: "App", icon: { name: a.name, icon: a.icon, appKey: a.key }, open: async () => ({ tab: await openApp(a.id) }) })),
      // The shell's own App Store (src/store), for the store's members.
      ...(store ? [{ key: "app:store", name: BUILTIN_APPS.store.name, meta: "App", icon: BUILTIN_APPS.store, open: async () => ({ path: `/apps/${STORE_ID}` }) }] : []),
    ],
    Drafts: unpromoted.map((d) => ({ key: `draft:${d.id}`, name: d.name, meta: "Draft", icon: { name: d.name, icon: d.icon, appKey: d.id }, open: async () => ({ path: `/dev/${d.id}` }) })),
    Settings: PLACES.map(({ name, meta, ...to }) => ({ key: `place:${name}`, name, meta, icon: SHELL_ICON, open: async () => to })),
    Files: files,
  };
  const typed = query.trim();
  // All, nothing typed: Home's files in Home's order (the last opened first). Typed: apps, drafts, appOS's places, then
  // files, best match first; equal ones keep that order, so "mark" puts the Markdown app ahead of a file called
  // "Markdown notes". Another tab is its kind alone: all of it, or what of it matches.
  const among = tab === "All" ? [...kinds.Apps, ...kinds.Drafts, ...kinds.Settings, ...files] : kinds[tab];
  const found = typed ? findByName<Hit>(among, typed, (h) => h.name) : tab === "All" ? files : among;
  const shown = found.slice(0, SHOWN);
  // The pick follows its row as files join the list; the top one until another is picked.
  const pick = Math.max(0, shown.findIndex((h) => h.key === picked));

  const open = (h: Hit) => {
    setOpening(h.key);
    setError(undefined);
    h.open().then(
      (to) => {
        dialog.current?.close();
        if ("settings" in to) openSettings(to.settings);
        else if ("path" in to) navigate(to.path);
        else openWhenReady(to.tab, () => navigate(`/apps/${to.tab}`));
      },
      (e: unknown) => {
        setOpening(undefined);
        setError(e instanceof Error ? e.message : String(e));
      },
    );
  };
  const move = (i: number) => {
    setPicked(shown[i]?.key);
    document.getElementById(`quick-open-${i}`)?.scrollIntoView({ block: "nearest" });
  };

  // Under All, apps are listed only once a name is typed, so their error shows only then.
  const appsNote =
    (tab === "Apps" || (tab === "All" && typed)) && apps instanceof Error ? (
      <p className="error quick-open-note" role="alert">
        Couldn't list your apps: {apps.message}
      </p>
    ) : null;
  const filesNote =
    tab !== "All" && tab !== "Files" ? null : tree instanceof Error ? (
      <p className="error quick-open-note" role="alert">
        Couldn't list your files: {tree.message}
      </p>
    ) : !loaded ? (
      <p className="quick-open-note">Loading your files…</p>
    ) : null;

  return (
    <Dialog ref={dialog} onClose={onClose} dismissOnBackdrop className="quick-open" aria-label="Quick open">
      <input
        type="text"
        role="combobox"
        aria-label="Name of an app, file or setting"
        aria-autocomplete="list"
        aria-controls="quick-open-list"
        aria-expanded={shown.length > 0}
        aria-activedescendant={shown.length ? `quick-open-${pick}` : undefined}
        placeholder="Open an app, file or setting"
        autoFocus
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setPicked(undefined);
        }}
        onKeyDown={(e) => {
          // While an input method (Japanese, Chinese…) is choosing a word, its keys are its own: Enter takes the word.
          // Safari sends that Enter after the word is in, as key code 229.
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (shown.length) move(Math.min(shown.length - 1, Math.max(0, pick + (e.key === "ArrowDown" ? 1 : -1))));
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (shown[pick] && !opening) open(shown[pick]);
          }
        }}
      />
      {shown.length > 0 ? (
        <>
          <ul id="quick-open-list" role="listbox" aria-label="Results">
            {shown.map((h, i) => (
              <li
                key={h.key}
                id={`quick-open-${i}`}
                role="option"
                aria-selected={i === pick}
                // Moving the pointer picks, so the row it's on is the one Enter opens; a list scrolled under a still one doesn't.
                onPointerMove={() => i !== pick && setPicked(h.key)}
                onClick={() => !opening && open(h)}
              >
                <AppIcon {...h.icon} />
                <span className="file-row-text">
                  <span className="file-row-title">
                    {h.name}
                    {h.ext && <span className="quick-open-ext">.{h.ext}</span>}
                  </span>
                  <span className="file-row-meta">{opening === h.key ? "Opening…" : h.meta}</span>
                </span>
              </li>
            ))}
          </ul>
          {found.length > SHOWN && <p className="quick-open-note">{`${found.length - SHOWN} more. Type more of the name to find them.`}</p>}
          {appsNote}
          {filesNote}
        </>
      ) : (
        <>
          {appsNote}
          {filesNote ??
            (appsNote && tab === "Apps" ? null : (
              <p className="quick-open-note">
                {tab !== "All" && tab !== "Files"
                  ? typed ? `No ${ONE[tab]} is called “${typed}”.` : `No ${tab.toLowerCase()} yet.`
                  : typed
                    ? tab === "All" ? `Nothing is called “${typed}”. Quick open looks at the names of apps, files and settings, not what's in files.` : `No file is called “${typed}”. Quick open looks at files' names, not what's in them.`
                    : "No files yet. Open an app to make one."}
              </p>
            ))}
        </>
      )}
      {error && (
        <p className="error quick-open-note" role="alert">
          {error}
        </p>
      )}
      <div className="quick-open-foot" role="tablist" aria-label="Filter results">
        {TABS.map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            aria-selected={name === tab}
            // A press keeps the caret in the field, so typing goes on.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setTab(name);
              setPicked(undefined);
            }}
          >
            {name}
          </button>
        ))}
      </div>
    </Dialog>
  );
}
