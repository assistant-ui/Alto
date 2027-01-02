import { byName } from "alto-ui/files";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { AppName, FileName, Name } from "../../components/file-name";
import { Dialog, dialogActions } from "../../components/dialog";
import { shownExtension } from "alto-ui/file-kinds";
import { folderPicture } from "alto-ui/folder";
import { hereNow } from "../../apps/catalog/other-apps";
import { AppIcon } from "../../components/app-icon";
import { CloudError } from "../../platform/cloud/request";
import { limited } from "../../platform/cloud/answer-limit";
import { ChoiceField, field, fieldInput, fieldLabel, fieldProblem, invalid, shake } from "../../components/choice-field";
import { HostIcon } from "../../components/glyph";
import { Icon } from "../../components/icon";
import type { InstalledApp } from "../../apps/records/model";
import { useAccount } from "../../account/session";
import { signIn } from "../../account/sign-in/sign-in";
import { ConfirmDialog } from "../../components/home-sheets";
import { isServerHost, type LiveWorkerEntry, type Sending } from "../../runtime/live-workers/hosts";
import { CLOUD, parseLiveWorkerId } from "../../../../../packages/protocol/src/live-workers";
import { hostInSentence, hostLabel } from "../location";
import {
  answerPick,
  currentPick,
  lastPlace,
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
} from "./picker";
import { fileName } from "../../../../../packages/protocol/src/shown-name";
import { ghostButton } from "../../components/button";
import { FolderDialog } from "../../components/folder-dialog";
import { changeFolder } from "../change-file";
import { MenuItem, MenuSeparator } from "../../components/menu";
import { filesUnread } from "../listing/unread";
import type { CloudFolder } from "../listing/cloud-tree";

const pickerRowMeta = "picker-row-meta flex-none text-caption text-muted-foreground";

const pickerRow = "picker-row w-full h-8 flex items-center gap-2.5 py-0 px-2 [border:none] rounded-md [background:none] text-foreground text-ui font-normal text-left cursor-pointer hover:[outline:none] hover:bg-hover [&.picker-row]:focus-visible:[outline:none] [&.picker-row]:focus-visible:bg-hover [&.picker-row]:[&:has(input:focus-visible)]:[outline:none] [&.picker-row]:[&:has(input:focus-visible)]:bg-hover focus-visible:[box-shadow:inset_0_0_0_1px_var(--muted)] [&:has(input[type='checkbox']:focus-visible)]:[box-shadow:inset_0_0_0_1px_var(--muted)] [&_input[type='checkbox']]:w-4 [&_input[type='checkbox']]:h-4 [&_input[type='checkbox']]:m-0 [&_input[type='checkbox']]:flex-none [&_input[type='checkbox']]:accent-foreground [&>svg]:flex-none [&>svg]:text-muted-foreground";

const pickerRowName = "picker-row-name flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap";

/** The person's role in a file, in words; nothing for their own. */
const roleWords = (role: string) => (role === "editor" ? "Can edit" : role === "viewer" ? "Can view" : "");
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fileCount = (n: number) => `${n} ${n === 1 ? "file" : "files"}`;

/** A folder's own picture. */
const folderMark = (f: CloudFolder) => <img className="flex-none" src={folderPicture(f, undefined, true)} alt="" width={16} height={16} draggable={false} />;

/** A name with its app's extension after it, dimmed: for show, never part of the name. */
const Named = ({ name, ext }: { name: string; ext?: string }) => (
  <span className={pickerRowName}>
    <FileName name={name} ext={ext} />
  </span>
);

type Row = { key: string; kind: "host"; host: string } | { key: string; kind: "folder"; folder: CloudFolder } | { key: string; kind: "file"; file: LiveWorkerEntry };

interface Tree {
  folders: CloudFolder[];
  named: Map<string, { title?: string; folder?: string; draft?: true }>;
  signedIn: boolean;
}

/**
 * The shell's Open and New dialogs. One at a time. Open browses: the hosts (when there are
 * several), a host's folders under breadcrumbs, and this app's files there, to pick one. New and Save are a few fields: the
 * app where there is a choice of it, the name, and where, a host and a folder (or a new one), each from a menu. The app
 * gets only what the user picked or made.
 */
export function FilePicker() {
  const [pick, setPick] = useState<PickRequest | undefined>(currentPick);
  useEffect(() => onPicks(() => setPick(currentPick())), []);
  const account = useAccount();
  if (!pick) return null;
  if (account.status === "signed-out" && newHosts().every((h) => h === CLOUD)) {
    // The Files app's New (an app's own asks don't come this far, mustHaveHosts): no host to make a file on.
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
  /** New folder was picked: its dialog is over this one. */
  const [making, setMaking] = useState(false);
  const [active, setActive] = useState(0);
  /** What was pressed is on its way, "asked" once its request is out: Cancel then no longer stops it. */
  const [busy, setBusy] = useState<false | "starting" | "asked">(false);
  const [error, setError] = useState<string | null>(null);
  /** The name is taken `at` that place, till either changes. */
  const [refused, setRefused] = useState<{ why: string; at: typeof place }>();
  const taken = refused?.at === place ? refused?.why : undefined;
  const { multiple, kind } = pick;

  useEffect(() => {
    let live = true;
    let named: Tree["named"] | undefined;
    const showTree = (next: Tree | undefined) => {
      if (!live) return;
      named = next?.named;
      setTree(next ?? { folders: [], named: new Map(), signedIn: false });
      setTreeUnread(!next);
    };
    if (pick.app && mode === "open") {
      const fileApp = pick.app;
      const asked = new Set<string>();
      setByHost(new Map());
      void pickable(fileApp, kind, (now) => {
        if (!live) return;
        setByHost(now);
        // Names as each file gives them, best effort while the list shows: each is a request, so only for those the cloud gives no name.
        const unnamed = [...now.values()].flatMap((list) => list?.map((f) => f.id) ?? []).filter((id) => !asked.has(id) && !named?.get(id)?.title);
        for (const id of unnamed) asked.add(id);
        if (unnamed.length) void pickTitles(fileApp, unnamed, (id, title) => live && setTitles((t) => ({ ...t, [id]: title }))).catch(() => {});
      }, showTree);
    } else {
      void pickTree(pick.app?.bundleId).then(showTree, () => showTree(undefined));
      if (!pick.app) void newableApps((l) => live && (setChoices(l), setApp((a) => a ?? l[0])));
    }
    return () => {
      live = false;
    };
  }, [pick.app, mode, kind]);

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

  /** A folder and the ones it is in, from the top. */
  const upTo = (id: string | undefined) => {
    const out: CloudFolder[] = [];
    for (let at = id, n = 0; at && n < 64; n++) {
      const f = folders.find((x) => x.id === at);
      if (!f) break;
      out.unshift(f);
      at = f.parent;
    }
    return out;
  };
  const path = upTo(place?.folder);
  /** The folder picked; none at the top. */
  const here = path.at(-1);
  const pathOf = (f: CloudFolder) => upTo(f.id).map((x) => x.name).join("/");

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
            .filter((f) => hostOf(f) === place.host && folderOf(f.id) === place.folder)
            .sort((a, b) => byName(titleOf(a.id), titleOf(b.id)))
            .map((file): Row => ({ key: `file:${file.id}`, kind: "file", file })),
        ];
  const unplaced = mode === "open" && treeUnread && !!byHost.get(CLOUD);
  const unread = (host: string) => (byHost.has(host) && !byHost.get(host)) || (host === CLOUD && mode !== "open" && treeUnread);
  const asking = (host: string) => (host === CLOUD && tree === null) || !byHost.has(host);
  const loading = place !== null && asking(place.host) && !unread(place.host);
  /** The hosts to say it of under the list, which isn't all there is without them; an empty one says it itself (`empty`). New and Save say it of the one the file goes to. */
  const missing = hosts.filter((h) => unread(h) && (mode === "open" ? h !== place?.host || rows.length > 0 : h === place?.host));

  const rowEls = () => [...(pane.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])];

  /** Goes to a place (null: the hosts); from the list, the focus follows to `focus` there, else its first row. */
  const go = (next: Place | null, focus = "") => {
    focusNext.current = pane.current?.contains(document.activeElement) ? focus : null;
    setError(null);
    setActive(0);
    setPlace(next);
  };
  const up = () => {
    if (!place) return;
    if (place.folder) go({ host: place.host, folder: folders.find((f) => f.id === place.folder)?.parent ?? "" }, `folder:${place.folder}`);
    else if (hosts.length > 1) go(null, `host:${place.host}`);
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
  }, [place, folders]);

  // New/Save: the name, selected, as a save sheet starts. Else the dialog itself: the arrow keys go into the list.
  useEffect(() => {
    const field = nameField.current;
    if ((mode === "new" || mode === "save") && field && !field.disabled) (field.focus(), field.select());
    else ref.current?.focus();
  }, [mode]);

  const answer = (ids: string[] | null, named?: string, made = false, folder?: string, of = app) => {
    if (answered.current) return;
    answered.current = true;
    answerPick(pick.id, ids, of, named, made, folder);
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
  /** The last press of Create or Save: what an earlier one is still told is no longer said. */
  const turn = useRef(0);
  /**
   * Does what was pressed, `work`, which ends in answer(). Until its request goes out (`sending`) nothing is made, however long the
   * app's build takes to go up, and Cancel stops it. From then on the dialog waits, for as long as a change is waited for:
   * then it says so and lets go. The request isn't stopped, and the dialog may still end with its answer: a Create's while its file is
   * the last one asked for, a Save's always, since a draft is saved once.
   */
  const press = (from: string, may: string, work: (sending: Sending) => Promise<void>, refused?: (e: CloudError) => boolean) => {
    const mine = ++turn.current;
    const waits = () => mine === turn.current && !answered.current;
    const late = () => new CloudError("unreachable", `${from === CLOUD ? "The Alto cloud" : from} didn't answer. ${may} all the same: look in Library before you try again.`);
    let over = false;
    let heard: (() => void) | undefined;
    const fail = (e: unknown) => {
      if (!waits()) return;
      if (over || !(e instanceof CloudError && refused?.(e))) setError(why(e));
      over = true;
      setBusy(false);
    };
    setBusy("starting");
    setError(null);
    setRefused(undefined);
    void work((now) => {
      heard?.();
      if (!waits()) throw new CloudError("cancelled", "The dialog was closed.");
      if (over) return;
      setBusy(now ? "asked" : "starting");
      if (now) limited("change", late, () => new Promise<void>((done) => (heard = done))).catch(fail);
    })
      .catch(fail)
      .finally(() => heard?.());
  };

  /** The file last asked for, and what the cloud makes each one under: pressed anew after no answer, it finds the one there is, if any, and makes no second. */
  const under = useRef({ file: "", once: new Map<string, string>() });
  const create = (at = place) => {
    if (!app || !at || busy) return;
    const folder = keepsFolders(at.host) ? at.folder : "";
    const named = name.trim() || app.name;
    const file = JSON.stringify([app.bundleId, at.host, folder, named]);
    under.current.file = file;
    const once = under.current.once.get(file) ?? crypto.randomUUID();
    under.current.once.set(file, once);
    press(
      at.host,
      "Your file may be there",
      async (sending) => {
        // One that only the person's other devices had comes here with its first file.
        const of = await hereNow(app);
        if (of !== app) setApp(of);
        const id = await newOnHost(of, at.host, kind, { name: named, exact: renamed && !!name.trim(), ...(folder ? { folder } : {}), once, sending });
        // Another name or place was asked for since: that one ends the dialog.
        if (under.current.file !== file) return;
        remember(at);
        // The naming rule of where the file was made (Create on server makes it on the server while the device shows).
        answer([id], at.host === CLOUD ? named : undefined, true, undefined, of);
      },
      (e) => {
        // Made before, and in Trash since: the next press makes another.
        if (e.code === "exists") {
          under.current.file = "";
          under.current.once.delete(file);
        }
        if (e.code !== "name-taken") return false;
        // Where it was to go: the dialog may have moved there as this began (createOnServer).
        setRefused({ why: e.message, at });
        shake(nameField.current!.parentElement!);
        nameField.current!.select();
        return true;
      },
    );
  };

  const saveExisting = () => {
    const { save } = pick;
    if (!app || !place || !save || busy) return;
    const folder = keepsFolders(place.host) ? place.folder : "";
    const named = name.trim() || app.name;
    press(place.host, "Your file may be saved", async (sending) => {
      sending(true);
      const saved = await saveOnHost(app, save.liveWorker, { name: named, folder });
      remember();
      answer([save.liveWorker], saved.name, false, saved.folder);
    });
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
    create(to);
  };

  const onListKey = (e: KeyboardEvent) => {
    const els = rowEls();
    // On a row, or on the pane itself (an empty folder).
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
    const row = rows[i];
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

  const tabIndexOf = (r: Row) => (rows[Math.min(active, rows.length - 1)] === r ? 0 : -1);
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
          {folderMark(r.folder)}
          <span className={pickerRowName} translate="no">{r.folder.name}</span>
          <Icon name="arrow-right-01" size={14} />
        </button>
      );
    }
    const f = r.file;
    const title = fileName(titleOf(f.id)) ?? "Untitled";
    const ext = shownExtension({ ext: app?.extension }, title);
    const label = `${title} on ${hostLabel(place!.host)}`;
    const role = tree?.named.get(f.id)?.draft ? "Draft" : roleWords(f.role);
    if (multiple) {
      return (
        <label className={pickerRow}>
          <input type="checkbox" data-row={r.key} tabIndex={tabIndexOf(r)} checked={chosen.includes(f.id)} onChange={() => toggle(f.id)} aria-label={label} />
          <Named name={title} ext={ext} />
          {role && <span className={pickerRowMeta}>{role}</span>}
        </label>
      );
    }
    return (
      <button type="button" className={pickerRow} data-row={r.key} tabIndex={tabIndexOf(r)} aria-label={label} onClick={() => open([f.id])}>
        <Icon name="file-01" />
        <Named name={title} ext={ext} />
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
    ...(hosts.length > 1 ? [{ key: "hosts", label: "Hosts", to: null, here: place === null }] : []),
    ...(place ? [{ key: "host", label: hostLabel(place.host), to: { host: place.host, folder: "" }, here: !place.folder }] : []),
    ...(place ? path.map((f) => ({ key: f.id, label: f.name, to: { host: place.host, folder: f.id }, here: f.id === place.folder })) : []),
  ];

  return (
    <>
      <Dialog
        ref={ref}
        className={`file-picker [&_h2]:min-w-0 [&_h2]:overflow-hidden [&_h2]:text-ellipsis [&_h2]:whitespace-nowrap ${mode === "open" ? "[--dialog-width:500px]" : "[--dialog-width:400px]"} open:flex open:flex-col open:gap-4 focus:[outline:none] [&_.dialog-header]:[--icon:32px]`}
        heading={heading}
        icon={pick.app && <AppIcon name={pick.app.name} icon={pick.app.icon} appKey={pick.app.key} />}
        tabIndex={-1}
        busy={busy === "asked"}
        onClose={() => answer(null)}
        onKeyDown={(e) => {
          if (e.target !== ref.current || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
          e.preventDefault();
          (rowEls()[0] ?? pane.current)?.focus();
        }}
      >
        {(mode === "new" || mode === "save") && (
          <form
            className="picker-fields flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (mode === "save") return saveExisting();
              if (pending) return;
              if (server) createOnServer();
              else create();
            }}
          >
            {!pick.app && (
              <ChoiceField label="App" media={app && <AppIcon name={app.name} icon={app.icon} appKey={app.key} />} text={choices ? (app ? <AppName name={app.name} did={app.bundleId} /> : "No apps yet") : undefined}>
                {(choices ?? []).map((a) => (
                  <MenuItem key={a.id} checked={a.bundleId === app?.bundleId} media={<AppIcon name={a.name} icon={a.icon} appKey={a.key} />} onClick={() => setApp(a)}>
                    <AppName name={a.name} did={a.bundleId} />
                  </MenuItem>
                ))}
              </ChoiceField>
            )}
            <label className="flex flex-col gap-1.5">
              <span className={fieldLabel}>Name</span>
              <span className={`${field} ${invalid} relative cursor-text has-disabled:text-kit-ink-2 has-disabled:cursor-default`}>
                <input
                  ref={nameField}
                  className={fieldInput}
                  value={keepsNames ? name : appName}
                  disabled={!keepsNames}
                  maxLength={120}
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={taken ? true : undefined}
                  onChange={(e) => (setName(e.target.value), setRenamed(true), setRefused(undefined))}
                />
                {app?.extension && (
                  // The app's extension, just after the name as typed: the name again, unseen, then the extension, dimmed.
                  <span className="absolute inset-y-0 inset-x-[9px] flex items-center overflow-hidden whitespace-pre pointer-events-none text-kit-ink-2 [&>span]:invisible" aria-hidden>
                    <span><Name>{keepsNames ? name : appName}</Name></span>.{app.extension}
                  </span>
                )}
              </span>
              {taken && <span className={fieldProblem} role="alert">{taken}</span>}
              {!keepsNames && place && <span className="text-caption text-muted-foreground">{hostLabel(place.host)} names new files after their app for now.</span>}
            </label>
            {mode === "new" && hosts.length > 1 && place && (
              <ChoiceField label="Keep it on" media={<HostIcon host={place.host} size={16} />} text={hostLabel(place.host)}>
                {hosts.map((h) => (
                  <MenuItem key={h} checked={h === place.host} media={<HostIcon host={h} size={16} />} onClick={() => h !== place.host && (setError(null), setPlace({ host: h, folder: "" }))}>
                    {hostLabel(h)}
                  </MenuItem>
                ))}
              </ChoiceField>
            )}
            {place?.host === CLOUD && (!tree || tree.signedIn) && (
              <ChoiceField label="Folder" media={here ? folderMark(here) : <Icon name="folder-01" size={16} />} text={tree ? (here ? pathOf(here) : "Top of your files") : undefined}>
                <MenuItem checked={!here} icon="folder-01" onClick={() => setPlace({ host: CLOUD, folder: "" })}>
                  Top of your files
                </MenuItem>
                {[...folders].sort((a, b) => byName(pathOf(a), pathOf(b))).map((f) => (
                  <MenuItem key={f.id} checked={f === here} media={folderMark(f)} onClick={() => setPlace({ host: CLOUD, folder: f.id })}>
                    {pathOf(f)}
                  </MenuItem>
                ))}
                <MenuSeparator />
                <MenuItem icon="add-01" onClick={() => setMaking(true)}>
                  New folder
                </MenuItem>
              </ChoiceField>
            )}
          </form>
        )}

        {mode === "open" && <section className="picker-browser flex flex-col border border-border rounded-lg overflow-hidden" aria-label="Where">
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
              <ul className="picker-list list-none m-0 p-0 grid gap-px" aria-label={`${appName} files`}>
                {rows.map((r) => (
                  <li key={r.key}>{renderRow(r)}</li>
                ))}
              </ul>
            )}
            {!loading && !rows.length && <p className="picker-empty m-0 py-8 px-4 text-center text-ui text-muted-foreground">{empty}</p>}
          </div>
        </section>}

        {warn && (
          // Alto.placement "server" on a device: a calm note, with its own way past it.
          <div className="picker-warning [&>svg]:flex-none [&>svg]:text-muted-foreground flex items-start gap-2.5 py-3 px-3.5 rounded-lg bg-muted text-ui leading-[1.45] [&>svg]:mt-px [&_p]:m-0 [&_button.ghost]:h-6.5 [&_button.ghost]:mt-1.5 [&_button.ghost]:mr-0 [&_button.ghost]:mb-0 [&_button.ghost]:-ml-2 [&_button.ghost]:rounded-full [&_button.ghost]:text-foreground [&_button.ghost]:text-ui" role="note">
            <Icon name="information-circle" />
            <div>
              <p>
                {appName} works best on a server. Agents can only reach it while <span className="picker-nowrap whitespace-nowrap">{device}</span> is awake, and services like ChatGPT can't reach it at all.
              </p>
              {server && (
                <button type="button" className={ghostButton} disabled={!!busy} onClick={() => create()}>
                  Create here anyway
                </button>
              )}
            </div>
          </div>
        )}

        {!error && (unplaced || missing.length > 0) && (
          <p className="picker-missing -mt-1 mx-0 mb-0 text-ui text-muted-foreground" role="status">
            {unplaced && "Alto can't read the names and folders of your cloud files right now, so drafts are listed too. "}
            {missing.length > 0 && filesUnread(missing).message}
          </p>
        )}

        {error && (
          <p className="picker-error -mt-1 mx-0 mb-0 text-ui text-danger" role="alert">
            {error}
          </p>
        )}

        <footer className={`${dialogActions} picker-foot [&.picker-foot]:m-0`}>
          {mode === "open" && (
            <button type="button" className="ghost picker-foot-start mr-auto" onClick={() => (setPlace((p) => p ?? { host: hosts[0], folder: "" }), setMode("new"))}>
              New…
            </button>
          )}
          <button
            type="button"
            className="ghost"
            disabled={busy === "asked"}
            onClick={() => ref.current?.close()}
          >
            Cancel
          </button>
          {mode === "save" ? (
            <button type="button" disabled={!!busy || !app || !place} onClick={saveExisting}>
              {busy ? "Saving…" : "Save"}
            </button>
          ) : mode === "new" ? (
            <button type="button" disabled={!!busy || !app || !place || pending} onClick={() => (server ? createOnServer() : create())}>
              {busy ? "Creating…" : server || pending ? "Create on server" : "Create"}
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
      {making && place && (
        <FolderDialog
          parent={here?.name}
          onSave={async (folderName, look) => {
            const made = await changeFolder({ op: "mkdir", name: folderName, parent: place.folder, ...look });
            if (!made) throw new Error("The folder wasn't made.");
            setTree((t) => t && { ...t, folders: [...t.folders, made] });
            return made;
          }}
          onClose={(made) => {
            setMaking(false);
            if (made) setPlace({ host: place.host, folder: made.id });
          }}
        />
      )}
    </>
  );
}
