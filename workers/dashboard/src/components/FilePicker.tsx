import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Dialog, dialogActions } from "./Dialog";
import { folderPicture } from "alto-ui/folder";
import { commitFirst, composing, escapes, radioKeys } from "alto-ui/keys";
import { AppIcon } from "./AppIcon";
import { HostIcon } from "./Glyph";
import { Icon } from "./Icon";
import type { InstalledApp } from "../lib/apps";
import { filesUnread, useAccount, type CloudFolder } from "../lib/cloud";
import { signIn } from "../lib/sign-in";
import { ConfirmDialog } from "./HomeSheets";
import { isServerHost, type LiveWorkerEntry } from "../lib/live-workers/hosts";
import { CLOUD, parseLiveWorkerId } from "../lib/live-workers/model";
import { hostInSentence, hostLabel } from "../lib/files";
import {
  answerPick,
  currentPick,
  lastPlace,
  newCloudFolder,
  newHosts,
  newOnHost,
  newableApps,
  onPicks,
  pickTitles,
  pickTree,
  pickable,
  rememberPlace,
  saveOnHost,
  type PickRequest,
  type Place,
} from "../lib/picker";
import { fileName } from "../lib/shown-name";
import { ghostButton } from "./Button";

const pickerLabel = "picker-label text-ui text-muted-foreground";

const pickerRowMeta = "picker-row-meta flex-none text-caption text-muted-foreground";

const pickerRow = "picker-row w-full h-8 flex items-center gap-2.5 py-0 px-2 [border:none] rounded-md [background:none] text-foreground text-ui font-normal text-left cursor-pointer hover:[outline:none] hover:bg-hover [&.picker-row]:focus-visible:[outline:none] [&.picker-row]:focus-visible:bg-hover [&.picker-row]:[&:has(input:focus-visible)]:[outline:none] [&.picker-row]:[&:has(input:focus-visible)]:bg-hover focus-visible:[box-shadow:inset_0_0_0_1px_var(--muted)] [&:has(input[type='checkbox']:focus-visible)]:[box-shadow:inset_0_0_0_1px_var(--muted)] [&_input[type='checkbox']]:w-4 [&_input[type='checkbox']]:h-4 [&_input[type='checkbox']]:m-0 [&_input[type='checkbox']]:flex-none [&_input[type='checkbox']]:accent-foreground [&>svg]:flex-none [&>svg]:text-muted-foreground";

const pickerRowName = "picker-row-name flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap";

/** The person's role in a file, in words; nothing for their own. */
const roleWords = (role: string) => (role === "editor" ? "Can edit" : role === "viewer" ? "Can view" : "");
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fileCount = (n: number) => `${n} ${n === 1 ? "file" : "files"}`;

/** A name with its app's extension after it, dimmed: for show, never part of the name. */
const Named = ({ name, ext }: { name: string; ext?: string }) => (
  <span className={pickerRowName}>
    {name}
    {ext && <span className="picker-ext text-muted-foreground">.{ext}</span>}
  </span>
);

type Row = { key: string; kind: "host"; host: string } | { key: string; kind: "folder"; folder: CloudFolder } | { key: string; kind: "file"; file: LiveWorkerEntry };

interface Tree {
  folders: CloudFolder[];
  named: Map<string, { title?: string; folder?: string; draft?: true }>;
  signedIn: boolean;
}

/**
 * The shell's Open and New dialogs (src/lib/picker.ts). One at a time. Both browse the same way, as a save sheet:
 * the hosts (when there are several), a host's folders under breadcrumbs, and this app's files there. Open picks a
 * file; New takes a name, a folder (or a new one) and Create. The app gets only what the user picked or made.
 */
export function FilePicker() {
  const [pick, setPick] = useState<PickRequest | undefined>(currentPick);
  useEffect(() => onPicks(() => setPick(currentPick())), []);
  const account = useAccount();
  if (!pick) return null;
  if (account.status === "signed-out" && newHosts().every((h) => h === CLOUD)) {
    // The Files app's New (an app's own asks don't come this far, picker.ts mustHaveHosts): no host to make a file on.
    return <ConfirmDialog key={pick.id} title="New file" text="Files made here are kept in your account. Sign in or create one." action="Sign in" harmless onClose={() => answerPick(pick.id, null)} onConfirm={() => signIn()} />;
  }
  return <PickerDialog key={pick.id} pick={pick} />;
}

/** Where the dialog starts: the Files app's folder, else where this app's last file was made or picked here, else the default host's top. */
function startAt(pick: PickRequest, hosts: string[]): Place {
  if (pick.at && hosts.includes(pick.at.host)) return pick.at;
  return (pick.app && lastPlace(pick.app.bundleId)) || { host: hosts[0], folder: "" };
}

function PickerDialog({ pick }: { pick: PickRequest }) {
  const ref = useRef<HTMLDialogElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const crumbs = useRef<HTMLElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const answered = useRef(false);
  const closing = useRef(false);
  const committing = useRef(false);
  /** After a move from the list: the row to focus next ("" the first). */
  const focusNext = useRef<string | null>(null);
  const hosts = useMemo(newHosts, []);
  const [mode, setMode] = useState(pick.mode);
  const [choices, setChoices] = useState<InstalledApp[] | null>(null);
  const [app, setApp] = useState<InstalledApp | undefined>(pick.app);
  /** This app's files by host: undefined for one that didn't answer, none for one still being asked. */
  const [byHost, setByHost] = useState<ReadonlyMap<string, LiveWorkerEntry[] | undefined>>(new Map());
  const files = useMemo(() => [...byHost.values()].flatMap((list) => list ?? []), [byHost]);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [tree, setTree] = useState<Tree | null>(null);
  /** The cloud's folders and names couldn't be read. */
  const [treeUnread, setTreeUnread] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  /** null: the list of hosts. */
  const [place, setPlace] = useState<Place | null>(() => startAt(pick, hosts));
  const [name, setName] = useState(pick.save?.name ?? pick.app?.name ?? "");
  const [renamed, setRenamed] = useState(Boolean(pick.save?.name));
  const [making, setMaking] = useState(false);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { multiple, kind } = pick;

  useEffect(() => {
    let live = true;
    pickTree(pick.app?.bundleId).then(
      (t) => live && setTree(t),
      // The other hosts can still be picked from.
      () => live && (setTree({ folders: [], named: new Map(), signedIn: false }), setTreeUnread(true)),
    );
    // The Files app's New: the user picks the app too.
    if (!pick.app) void newableApps().then((l) => live && (setChoices(l), setApp((a) => a ?? l[0])));
    return () => {
      live = false;
    };
  }, [pick.app, pick.mode]);

  useEffect(() => {
    if (!app) return;
    let live = true;
    setByHost(new Map());
    const asked = new Set<string>();
    void pickable(app, kind, (now) => {
      if (!live) return;
      setByHost(now);
      // Names as each file gives them, best effort; the list shows meanwhile.
      const unnamed = [...now.values()].flatMap((list) => list?.map((f) => f.id) ?? []).filter((id) => !asked.has(id));
      for (const id of unnamed) asked.add(id);
      void pickTitles(app, unnamed, (id, title) => live && setTitles((t) => ({ ...t, [id]: title }))).catch(() => {});
    });
    return () => {
      live = false;
    };
  }, [app, kind]);

  // The Files app's New: the name follows the app picked until the user types one.
  useEffect(() => {
    if (app && !renamed) setName(app.name);
  }, [app, renamed]);

  const keepsFolders = (host: string) => host === CLOUD && !!tree?.signedIn;
  const folders = useMemo(() => tree?.folders ?? [], [tree]);
  const known = useMemo(() => new Set(folders.map((f) => f.id)), [folders]);

  // A folder that's gone since (the last place, or deleted elsewhere): its host's top.
  useEffect(() => {
    if (tree && place?.folder && !known.has(place.folder)) setPlace({ host: place.host, folder: "" });
  }, [tree, known, place]);

  const path = useMemo(() => {
    const out: CloudFolder[] = [];
    for (let at = place?.folder, n = 0; at && n < 64; n++) {
      const f = folders.find((x) => x.id === at);
      if (!f) break;
      out.unshift(f);
      at = f.parent;
    }
    return out;
  }, [folders, place]);

  const titleOf = (id: string) => tree?.named.get(id)?.title ?? titles[id] ?? app?.name ?? "";
  const hostOf = (f: LiveWorkerEntry) => parseLiveWorkerId(f.id)?.host;
  const folderOf = (id: string) => {
    const at = tree?.named.get(id)?.folder;
    return at && known.has(at) ? at : "";
  };

  const rows: Row[] =
    place === null
      ? hosts.map((host) => ({ key: `host:${host}`, kind: "host", host }))
      : [
          ...(keepsFolders(place.host) ? folders.filter((f) => f.parent === place.folder).sort((a, b) => byName(a.name, b.name)) : []).map(
            (folder): Row => ({ key: `folder:${folder.id}`, kind: "folder", folder }),
          ),
          ...files
            .filter((f) => hostOf(f) === place.host && folderOf(f.id) === place.folder && (mode === "open" || !tree?.named.get(f.id)?.draft))
            .sort((a, b) => byName(titleOf(a.id), titleOf(b.id)))
            .map((file): Row => ({ key: `file:${file.id}`, kind: "file", file })),
        ];
  /** The rows the keyboard moves through: in New/Save, this app's files are there to see, not to pick. */
  const nav = rows.filter((r) => r.kind !== "file" || mode === "open");
  /** Whether what is on a host isn't known, as it doesn't answer: the cloud's folders and names too. */
  const unread = (host: string) => (byHost.has(host) && !byHost.get(host)) || (host === CLOUD && treeUnread);
  const asking = (host: string) => (host === CLOUD && tree === null) || (mode === "open" && !byHost.has(host));
  const loading = place !== null && asking(place.host) && !unread(place.host);
  /** The hosts to say it of under the list, which isn't all there is without them; an empty one says it itself (`empty`). */
  const missing = hosts.filter((h) => unread(h) && (h === place?.host ? rows.length > 0 : mode === "open"));
  const fixedHost = mode === "save";

  const rowEls = () => [...(pane.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])];

  /** Goes to a place (null: the hosts); from the list, the focus follows to `focus` there, else its first row. */
  const go = (next: Place | null, focus = "") => {
    if (fixedHost && next === null) return;
    focusNext.current = pane.current?.contains(document.activeElement) ? focus : null;
    setMaking(false);
    setError(null);
    setActive(0);
    setPlace(next);
  };
  const up = () => {
    if (!place) return;
    if (place.folder) go({ host: place.host, folder: folders.find((f) => f.id === place.folder)?.parent ?? "" }, `folder:${place.folder}`);
    else if (!fixedHost && hosts.length > 1) go(null, `host:${place.host}`);
  };

  useLayoutEffect(() => {
    const key = focusNext.current;
    if (key === null) return;
    focusNext.current = null;
    const els = rowEls();
    const i = Math.max(0, key ? els.findIndex((el) => el.dataset.row === key) : 0);
    setActive(i);
    (els[i] ?? pane.current)?.focus();
  }, [place]);

  // The breadcrumbs end at where the dialog is, however deep.
  useLayoutEffect(() => {
    if (crumbs.current) crumbs.current.scrollLeft = crumbs.current.scrollWidth;
  }, [place, path]);

  // New/Save: the name, selected, as a save sheet starts. Else the dialog itself: the arrow keys go into the list.
  useEffect(() => {
    const field = nameField.current;
    if ((mode === "new" || mode === "save") && field && !field.disabled) (field.focus(), field.select());
    else ref.current?.focus();
  }, [mode]);

  const answer = (ids: string[] | null, named?: string, made = false, folder?: string) => {
    if (answered.current) return;
    answered.current = true;
    answerPick(pick.id, ids, app, named, made, folder);
  };
  const remember = (at = place) => {
    if (app && at) rememberPlace(app.bundleId, { host: at.host, folder: keepsFolders(at.host) ? at.folder : "" });
  };
  const open = (ids: string[]) => {
    // Where a picked file is: here when one is, else the first one's place (the person may have browsed on after).
    const picked = files.filter((f) => ids.includes(f.id));
    const here = picked.find((f) => place && hostOf(f) === place.host && folderOf(f.id) === place.folder);
    const first = picked[0] && hostOf(picked[0]);
    remember(here || !picked[0] || !first ? place : { host: first, folder: folderOf(picked[0].id) });
    // One file: its name as shown here, for its tab.
    answer(ids, ids.length === 1 ? titleOf(ids[0]) : undefined);
  };
  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  const keepsNames = place === null || place.host === CLOUD;
  const create = async (at = place) => {
    if (!app || !at || busy || committing.current) return;
    setBusy(true);
    setError(null);
    try {
      const folder = keepsFolders(at.host) ? at.folder : "";
      const named = name.trim() || app.name;
      const id = await newOnHost(app, at.host, kind, { name: named, ...(folder ? { folder } : {}) });
      remember(at);
      // The naming rule of where the file was made (Create on server makes it on the server while the device shows).
      answer([id], at.host === CLOUD ? named : undefined, true);
    } catch (e) {
      setError(why(e));
      setBusy(false);
    }
  };

  const saveExisting = async (at = place) => {
    if (!app || !at || !pick.save || busy || committing.current) return;
    setBusy(true);
    setError(null);
    try {
      const folder = keepsFolders(at.host) ? at.folder : "";
      const named = name.trim() || app.name;
      const saved = await saveOnHost(app, pick.save.liveWorker, { name: named, folder });
      remember(at);
      answer([pick.save.liveWorker], saved.name, false, saved.folder);
    } catch (e) {
      setError(why(e));
      setBusy(false);
    }
  };

  // alto.placement "server" and a device picked: a warning, and Create on server (the default) or Create here anyway.
  const servers = hosts.filter((h) => isServerHost(h) && (h !== CLOUD || !!tree?.signedIn));
  const warn = mode === "new" && app?.placement === "server" && place !== null && !isServerHost(place.host);
  // The cloud counts as a server once its listing says it's signed in. Until then no server is picked (Create on server
  // waits), or a quick click would make the file on another server.
  const pending = warn && tree === null && hosts.includes(CLOUD);
  const server = warn && !pending ? servers[0] : undefined;
  const device = place && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(place.host) ? "this device" : hostInSentence(place?.host ?? "");
  /** Create on server: the location switches to the server (where this app's last file there went, else its top), and the file is made there. */
  const createOnServer = () => {
    if (!app || !server || busy) return;
    const last = lastPlace(app.bundleId);
    const to = { host: server, folder: last?.host === server && keepsFolders(server) && known.has(last.folder) ? last.folder : "" };
    go(to);
    void create(to);
  };

  /** New folder's row: Enter or leaving it makes the folder and goes in; Esc or an empty name drops it. */
  const makeFolder = async (raw: string) => {
    if (!place || committing.current) return;
    const folderName = raw.replace(/\s+/g, " ").trim();
    if (!folderName) return setMaking(false);
    committing.current = true;
    setBusy(true);
    setError(null);
    try {
      const made = await newCloudFolder(folderName, place.folder);
      setTree((t) => t && { ...t, folders: [...t.folders, made] });
      setMaking(false);
      setActive(0);
      // Into it, unless the person went to another folder while it was made.
      setPlace((p) => (p && p.host === place.host && p.folder === place.folder ? { host: place.host, folder: made.id } : p));
      // Back to the name: Enter now makes the file in the new folder.
      nameField.current?.focus();
    } catch (e) {
      setError(why(e));
    } finally {
      committing.current = false;
      setBusy(false);
    }
  };

  const onListKey = (e: KeyboardEvent) => {
    const els = rowEls();
    // On a row, or on the pane itself (an empty folder): not in New folder's name.
    const i = els.indexOf(document.activeElement as HTMLElement);
    if (i < 0 && document.activeElement !== pane.current) return;
    const move = (to: number) => {
      e.preventDefault();
      const j = Math.max(0, Math.min(els.length - 1, to));
      if (!els[j]) return;
      setActive(j);
      els[j].focus();
      els[j].scrollIntoView({ block: "nearest" });
    };
    const row = nav[i];
    switch (e.key) {
      case "ArrowDown":
        return move(i + 1);
      case "ArrowUp":
        return move(i - 1);
      case "Home":
        return move(0);
      case "End":
        return move(els.length - 1);
      case "ArrowRight":
        if (row?.kind === "host") (e.preventDefault(), go({ host: row.host, folder: "" }));
        if (row?.kind === "folder") (e.preventDefault(), go({ host: place!.host, folder: row.folder.id }));
        return;
      case "ArrowLeft":
      case "Backspace":
        e.preventDefault();
        return up();
      case "Enter":
        // A checkbox row: Enter picks it too.
        if (row?.kind === "file" && multiple) (e.preventDefault(), toggle(row.file.id));
        return;
    }
  };

  const tabIndexOf = (r: Row) => (nav[Math.min(active, nav.length - 1)] === r ? 0 : -1);
  const renderRow = (r: Row): ReactNode => {
    if (r.kind === "host") {
      const n = byHost.get(r.host)?.length;
      return (
        <button type="button" className={pickerRow} data-row={r.key} tabIndex={tabIndexOf(r)} aria-label={`Host ${hostLabel(r.host)}`} onClick={() => go({ host: r.host, folder: "" })}>
          <HostIcon host={r.host} />
          <span className={pickerRowName}>{hostLabel(r.host)}</span>
          {unread(r.host) ? <span className={pickerRowMeta}>Out of reach</span> : n !== undefined && <span className={pickerRowMeta}>{fileCount(n)}</span>}
          <Icon name="arrow-right-01" size={14} />
        </button>
      );
    }
    if (r.kind === "folder") {
      return (
        <button
          type="button"
          className={pickerRow}
          data-row={r.key}
          tabIndex={tabIndexOf(r)}
          aria-label={`Folder ${r.folder.name}`}
          onClick={() => go({ host: place!.host, folder: r.folder.id })}
        >
          <img className="flex-none" src={folderPicture({ color: r.folder.color })} alt="" width={16} height={16} draggable={false} />
          <span className={pickerRowName}>{r.folder.name}</span>
          <Icon name="arrow-right-01" size={14} />
        </button>
      );
    }
    const f = r.file;
    const title = fileName(titleOf(f.id)) ?? "Untitled";
    const label = `${title} on ${hostLabel(place!.host)}`;
    const role = tree?.named.get(f.id)?.draft ? "Draft" : roleWords(f.role);
    if (mode === "new" || mode === "save") {
      return (
        <div className="picker-row w-full h-8 flex items-center gap-2.5 py-0 px-2 [border:none] rounded-md [background:none] text-ui font-normal text-left hover:[outline:none] [&.picker-row]:focus-visible:[outline:none] focus-visible:bg-hover [&.picker-row]:[&:has(input:focus-visible)]:[outline:none] [&:has(input:focus-visible)]:bg-hover focus-visible:[box-shadow:inset_0_0_0_1px_var(--muted)] [&:has(input[type='checkbox']:focus-visible)]:[box-shadow:inset_0_0_0_1px_var(--muted)] [&_input[type='checkbox']]:w-4 [&_input[type='checkbox']]:h-4 [&_input[type='checkbox']]:m-0 [&_input[type='checkbox']]:flex-none [&_input[type='checkbox']]:accent-foreground [&>svg]:flex-none [&>svg]:text-muted-foreground dim cursor-default text-muted-foreground [&.picker-row:hover]:[background:none]" aria-disabled="true">
          <Icon name="file-01" />
          <Named name={title} ext={app?.extension} />
        </div>
      );
    }
    if (multiple) {
      return (
        <label className={pickerRow}>
          <input type="checkbox" data-row={r.key} tabIndex={tabIndexOf(r)} checked={chosen.includes(f.id)} onChange={() => toggle(f.id)} aria-label={label} />
          <Named name={title} ext={app?.extension} />
          {role && <span className={pickerRowMeta}>{role}</span>}
        </label>
      );
    }
    return (
      <button type="button" className={pickerRow} data-row={r.key} tabIndex={tabIndexOf(r)} aria-label={label} onClick={() => open([f.id])}>
        <Icon name="file-01" />
        <Named name={title} ext={app?.extension} />
        {role && <span className={pickerRowMeta}>{role}</span>}
      </button>
    );
  };

  const appName = app?.name ?? "";
  const empty =
    place === null ? "" : unread(place.host) ? filesUnread([place.host]).message : !byHost.has(place.host) && app ? "" : keepsFolders(place.host) ? `No folders or ${appName} files here.` : `No ${appName} files on ${hostInSentence(place.host)} yet.`;
  const heading =
    mode === "save"
      ? (pick.save?.heading ?? `Save ${appName} file`)
      : mode === "open"
        ? `Open in ${appName}`
        : app && pick.app
          ? `New ${app.name} file`
          : "New file";
  const trail: { key: string; label: string; to: Place | null; here: boolean }[] = [
    ...(!fixedHost && hosts.length > 1 ? [{ key: "hosts", label: "Hosts", to: null, here: place === null }] : []),
    ...(place ? [{ key: "host", label: hostLabel(place.host), to: { host: place.host, folder: "" }, here: !place.folder }] : []),
    ...(place ? path.map((f) => ({ key: f.id, label: f.name, to: { host: place.host, folder: f.id }, here: f.id === place.folder })) : []),
  ];

  return (
    // The shell's Open and New dialogs, as a save sheet: the name, then where (the hosts, a host's folders under
    // breadcrumbs, this app's files there), then one primary action.
    <Dialog
      ref={ref}
      className="file-picker [&_h2]:min-w-0 [&_h2]:overflow-hidden [&_h2]:text-ellipsis [&_h2]:whitespace-nowrap [--dialog-width:500px] open:flex open:flex-col open:gap-4 focus:[outline:none] [&_.dialog-header]:[--icon:32px]"
      heading={heading}
      icon={app && <AppIcon name={app.name} icon={app.icon} appKey={app.key} />}
      tabIndex={-1}
      onClose={() => answer(null)}
      onCancel={(e) => {
        // Esc in New folder's row drops the row, not the dialog.
        if (making) (e.preventDefault(), setMaking(false));
      }}
      onKeyDown={(e) => {
        if (e.target !== ref.current || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
        e.preventDefault();
        (rowEls()[0] ?? pane.current)?.focus();
      }}
    >
      {(mode === "new" || mode === "save") && (
        <form
          className="picker-fields grid grid-cols-[max-content_minmax(0,1fr)] [align-items:start] gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (mode === "save") return void saveExisting();
            if (pending) return;
            if (server) createOnServer();
            else void create();
          }}
        >
          {!pick.app && (
            <>
              {/* Level with the first line of what it labels: the name field (36px), the app chips (32px). */}
              <span className={`${pickerLabel} for-apps leading-[32px]`} id="picker-app-label">
                App
              </span>
              <div className="picker-apps flex flex-wrap gap-1.5" role="radiogroup" aria-labelledby="picker-app-label" onKeyDown={(e) => radioKeys(e, (i) => setApp(choices![i]))}>
                {(choices ?? []).map((a) => (
                  <button key={a.id} type="button" role="radio" tabIndex={a.id === app?.id ? 0 : -1} aria-checked={a.id === app?.id} className="picker-app h-8 inline-flex items-center gap-1.5 py-0 pr-3.5 pl-2 border border-border rounded-full bg-background text-foreground [&.picker-app]:[button&]:text-ui font-normal [button&]:[--icon:18px] hover:bg-hover aria-checked:border-transparent [button&[aria-checked='true']]:bg-selected aria-checked:font-book" onClick={() => setApp(a)}>
                    <AppIcon name={a.name} icon={a.icon} appKey={a.key} />
                    {a.name}
                  </button>
                ))}
              </div>
            </>
          )}
          <label className={`${pickerLabel} leading-[36px]`} htmlFor="picker-name">
            Name
          </label>
          {/* Home's field (.app-field), the input filling it so a click anywhere in it types. */}
          <div className="app-field [.create-app-name_&]:flex-1 [.create-app-name_&]:min-w-0 flex items-center gap-2 h-9 border border-border rounded-full bg-background text-muted-foreground cursor-text [transition:border-color_150ms_ease-in-out,box-shadow_150ms_ease-in-out] focus-within:border-focus-line [&.app-field]:data-invalid:border-danger data-invalid:[box-shadow:inset_0_0_0_0.5px_var(--danger)] [&.shaking]:[animation:field-shake_400ms_ease-in-out] [&_svg]:flex-none [&_input]:flex-1 [&.app-field]:[&_input]:min-w-0 [&_input]:h-full [&_input]:[border:none] [&_input]:[outline:none] [&_input]:[background:none] [&_input]:text-foreground [&_input]:[font-family:inherit] [&_input]:[font-style:inherit] [&_input]:leading-[inherit] [&.app-field]:[&_input]:text-body [&_input]:font-normal [&_input::placeholder]:text-placeholder [&_input::placeholder]:font-normal motion-reduce:[&.shaking]:[animation:none]! picker-name relative min-w-0 p-0 [&_input]:py-0 [&_input]:px-3.5 [&_input:disabled]:text-muted-foreground [&:has(input:disabled)]:bg-muted">
            <input
              id="picker-name"
              ref={nameField}
              value={keepsNames ? name : appName}
              disabled={!keepsNames}
              maxLength={120}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => (setName(e.target.value), setRenamed(true))}
            />
            {app?.extension && (
              // The app's extension, just after the name as typed: the name again, unseen, then the extension, dimmed.
              <span className="picker-name-ext absolute inset-y-0 inset-x-3.5 flex items-center overflow-hidden whitespace-pre pointer-events-none text-muted-foreground [&>span]:invisible" aria-hidden>
                <span>{keepsNames ? name : appName}</span>.{app.extension}
              </span>
            )}
          </div>
          {!keepsNames && place && <p className="picker-note col-[2] -mt-1.5 mx-0 mb-0 text-caption text-muted-foreground">{hostLabel(place.host)} names new files after their app for now.</p>}
        </form>
      )}

      <section className="picker-browser flex flex-col border border-border rounded-lg overflow-hidden" aria-label="Where">
        <nav className="picker-crumbs flex items-center gap-0.5 h-10 py-0 px-2 border-b border-b-(color:--dialog-line) text-ui whitespace-nowrap overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" ref={crumbs} aria-label="Location">
          {trail.map((c, i) => (
            <Fragment key={c.key}>
              {i > 0 && (
                <span className="picker-sep flex-none text-muted-foreground opacity-60" aria-hidden>
                  ›
                </span>
              )}
              {c.here ? (
                <span className="picker-crumb flex-none py-0 px-1.5 text-foreground font-book" aria-current="location">
                  {c.label}
                </span>
              ) : (
                <button type="button" className={`${ghostButton} picker-crumb flex-none [&.ghost]:h-6.5 [&.ghost]:rounded-full`} onClick={() => go(c.to)}>
                  {c.label}
                </button>
              )}
            </Fragment>
          ))}
        </nav>
        <div className="picker-pane h-57 p-1.5 overflow-y-auto [overscroll-behavior:contain] focus:[outline:none] max-xs:h-[min(228px,36dvh)]" ref={pane} tabIndex={-1} onKeyDown={onListKey}>
          {!loading && (
            <ul className="picker-list list-none m-0 p-0 grid gap-px" aria-label={mode === "open" ? `${appName} files` : "Folders"}>
              {making && (
                <li>
                  <div className="picker-row w-full h-8 flex items-center gap-2.5 py-0 px-2 [border:none] rounded-md [background:none] text-foreground text-ui font-normal text-left hover:[outline:none] hover:bg-hover [&.picker-row]:focus-visible:[outline:none] [&.picker-row]:focus-visible:bg-hover [&.picker-row]:[&:has(input:focus-visible)]:[outline:none] [&.picker-row]:[&:has(input:focus-visible)]:bg-hover focus-visible:[box-shadow:inset_0_0_0_1px_var(--muted)] [&:has(input[type='checkbox']:focus-visible)]:[box-shadow:inset_0_0_0_1px_var(--muted)] [&_input[type='checkbox']]:w-4 [&_input[type='checkbox']]:h-4 [&_input[type='checkbox']]:m-0 [&_input[type='checkbox']]:flex-none [&_input[type='checkbox']]:accent-foreground [&>svg]:flex-none [&>svg]:text-muted-foreground making cursor-default">
                    <Icon name="folder-01" />
                    <input
                      className="picker-folder-name [input&]:flex-1 [input&]:h-6.5 [input&]:-ml-1.5 py-0 px-1.5 [&.picker-folder-name]:[input&]:text-ui [&.picker-folder-name]:[input&:focus-visible]:[outline:none] focus-visible:border-focus-line"
                      aria-label="New folder name"
                      defaultValue="untitled folder"
                      maxLength={120}
                      autoComplete="off"
                      spellCheck={false}
                      autoFocus
                      onFocus={(e) => e.currentTarget.select()}
                      onKeyDown={(e) => {
                        // Enter and Esc while an input method composes are its own; the dialog's own Esc (onCancel) isn't told.
                        if (e.key === "Escape" && !escapes(e)) e.preventDefault();
                        if (composing(e)) return;
                        if (e.key === "Enter" && !commitFirst(e)) (e.preventDefault(), void makeFolder(e.currentTarget.value));
                        if (escapes(e)) (e.preventDefault(), e.stopPropagation(), (e.currentTarget.dataset.dropped = "1"), setMaking(false));
                      }}
                      // Leaving it makes the folder, unless Esc dropped it or Cancel is closing the dialog.
                      onBlur={(e) => !closing.current && !e.currentTarget.dataset.dropped && void makeFolder(e.currentTarget.value)}
                    />
                  </div>
                </li>
              )}
              {rows.map((r) => (
                <li key={r.key}>{renderRow(r)}</li>
              ))}
            </ul>
          )}
          {!loading && !rows.length && !making && <p className="picker-empty m-0 py-8 px-4 text-center text-ui text-muted-foreground">{empty}</p>}
        </div>
      </section>

      {warn && (
        // Alto.placement "server" on a device: a calm note, with its own way past it.
        <div className="picker-warning [&>svg]:flex-none [&>svg]:text-muted-foreground flex items-start gap-2.5 py-3 px-3.5 rounded-lg bg-muted text-ui leading-[1.45] [&>svg]:mt-px [&_p]:m-0 [&_button.ghost]:h-6.5 [&_button.ghost]:mt-1.5 [&_button.ghost]:mr-0 [&_button.ghost]:mb-0 [&_button.ghost]:-ml-2 [&_button.ghost]:rounded-full [&_button.ghost]:text-foreground [&_button.ghost]:text-ui" role="note">
          <Icon name="information-circle" />
          <div>
            <p>
              {appName} works best on a server. Agents can only reach it while <span className="picker-nowrap whitespace-nowrap">{device}</span> is awake, and services like ChatGPT can't reach it at all.
            </p>
            {server && (
              <button type="button" className={ghostButton} disabled={busy} onClick={() => void create()}>
                Create here anyway
              </button>
            )}
          </div>
        </div>
      )}

      {!error && missing.length > 0 && (
        <p className="picker-missing -mt-1 mx-0 mb-0 text-ui text-muted-foreground" role="status">
          {filesUnread(missing).message}
        </p>
      )}

      {error && (
        <p className="picker-error -mt-1 mx-0 mb-0 text-ui text-danger" role="alert">
          {error}
        </p>
      )}

      <footer className={`${dialogActions} picker-foot [&.picker-foot]:m-0`}>
        {mode === "open" ? (
          <button type="button" className="ghost picker-foot-start mr-auto" onClick={() => setMode("new")}>
            New…
          </button>
        ) : (
          place &&
          keepsFolders(place.host) && (
            <button type="button" className="ghost picker-foot-start mr-auto" disabled={making || busy} onClick={() => setMaking(true)}>
              New folder
            </button>
          )
        )}
        <button
          type="button"
          className="ghost"
          // Cancel while New folder's row is open drops the row: no folder.
          onPointerDown={() => (closing.current = true)}
          onPointerLeave={() => (closing.current = false)}
          onClick={() => ref.current?.close()}
        >
          Cancel
        </button>
        {mode === "save" ? (
          <button type="button" disabled={busy || !app || !place} onClick={() => void saveExisting()}>
            {busy && !making ? "Saving…" : "Save"}
          </button>
        ) : mode === "new" ? (
          <button type="button" disabled={busy || !app || !place || pending} onClick={() => (server ? createOnServer() : void create())}>
            {busy && !making ? "Creating…" : server || pending ? "Create on server" : "Create"}
          </button>
        ) : (
          multiple && (
            <button type="button" disabled={chosen.length === 0} onClick={() => open(chosen)}>
              {chosen.length > 1 ? `Open ${chosen.length} files` : "Open"}
            </button>
          )
        )}
      </footer>
    </Dialog>
  );
}
