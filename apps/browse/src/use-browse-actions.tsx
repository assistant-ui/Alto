// File, folder, app, Trash and location actions for Browse, and the questions shown over the page before they run.
import { alto, CloudError, type FileIndex, type IndexedFile, type TrashedFile } from "@alto-os/sdk";
import { Picture } from "alto-ui/app-info";
import { customLimitText } from "alto-ui/app-info/says";
import { copyText } from "alto-ui/clipboard";
import { errorText } from "alto-ui/error-text";
import { canRename as canRenameFile, goesForGood, isDraft, pathTo } from "alto-ui/files";
import { folderChange, folderPicture } from "alto-ui/folder";
import { Icon } from "alto-ui/kit";
import { cancelled, each, named } from "alto-ui/named";
import { typedDollars } from "alto-ui/typed-number";
import { useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import { type Ask } from "./asking";
import { placeIcon, type Browse } from "./browse-context";
import { addsLocations, appsOf, backTo, dropWord, dropWordOf, folderId, holderOf, items, keepsLooks, moveTargets, opensInTrash, samePlace, sharedTargets, withPin, type Entry, type FileEntry, type Host, type Made, type Place } from "./files";
import { type Dragged } from "./pane";
import { leaving, type Say } from "./use-browse-index";

let asked = 0;
/** What is on its way out of its list, by its entry's id: Put back or Delete pressed again meanwhile is the same one's. */
const goingOut = new Set<string>();
const stays = ({ id }: { id: string }) => !goingOut.has(id);

export function useBrowseActions({
  index,
  trash,
  place,
  selected,
  marked,
  setMarked,
  query,
  keeps,
  takes,
  folderOn,
  made,
  load,
  run,
  outOfTrash,
  setListed,
  say,
  go,
  nowOf,
  dropTabs,
  carriedOf,
  moveInto,
}: {
  index: FileIndex | undefined;
  trash: TrashedFile[];
  place: Place;
  selected: string;
  marked: string[];
  setMarked: Dispatch<SetStateAction<string[]>>;
  query: string;
  keeps: Host | undefined;
  takes: Host | undefined;
  folderOn: (host: { id: string }) => string;
  made: RefObject<Made>;
  load: () => Promise<void>;
  run: (work: () => Promise<unknown>, failing: string) => Promise<void>;
  outOfTrash: (files: TrashedFile[], work: () => Promise<unknown>) => Promise<void>;
  setListed: Dispatch<SetStateAction<FileIndex | undefined>>;
  say: Say;
  go: (place: Place, select?: string) => void;
  nowOf: (tab: FileEntry) => FileEntry;
  dropTabs: (gone: (tab: FileEntry) => boolean) => void;
  carriedOf: (entry: Entry) => Dragged[];
  moveInto: (what: Dragged[], host: string, into: string) => Promise<void> | undefined;
}) {
  const [ask, setAsk] = useState<Ask>();

  /** What is on the page once something awaited is done. */
  const now = useRef({ place, selected, query, ask });
  now.current = { place, selected, query, ask };

  const canRename = (entry: Entry) => !!index && (entry.kind === "folder" || (entry.kind === "file" && canRenameFile(index, entry.file)));
  const asks = (a: Ask extends infer A ? (A extends Ask ? Omit<A, "n"> : never) : never) => (setAsk({ ...a, n: ++asked } as Ask), asked);

  /** `run` for what goes (`goingOut`): each counts as going until the lists are read again, or it couldn't go. */
  const runOut = (ids: string[], work: () => Promise<unknown>, failing: string) => {
    for (const id of ids) goingOut.add(id);
    let cleared = false;
    const over = () => {
      // After a failure, a retry may own these ids by the time the reload ends.
      if (cleared) return;
      cleared = true;
      for (const id of ids) goingOut.delete(id);
    };
    return run(() => work().catch((e: unknown) => (over(), Promise.reject(e))), failing).finally(over);
  };

  /** Asks before these go for good (`all`: with Empty Trash). Only as they were shown: one put back and deleted again meanwhile stays. */
  const askForever = (files: TrashedFile[], failing: string, all = false) =>
    asks({ kind: "confirm", ...goesForGood(files, all), done: () => run(() => outOfTrash(files, () => alto.files.emptyTrash(files)), failing) });

  /** For `each`, of what is selected, which is several things though the action may be for one of them: where only some were done, the rest alone stay selected. */
  const leaves = <T,>(idOf: (one: T) => string) => (undone: T[]) => setMarked(leaving(marked, undone.map(idOf)));
  const fileId = (f: IndexedFile) => `file:${f.key}`;

  /** Files that went from here: out of the list and the panel now, though their host may be a while listing the rest again. */
  function went(keys: string[]) {
    dropTabs((t) => keys.includes(nowOf(t).file.key));
    setListed((was) => was && { ...was, files: was.files.filter((f) => !keys.includes(f.key)) });
  }

  /** Before an export: what is in it, and that it isn't a copy of the file. */
  const askExport = (files: IndexedFile[], done: () => void) =>
    asks({
      kind: "confirm",
      title: files.length > 1 ? `Export the data of ${items(files.length)}?` : `Export the data of ${files[0]!.title}?`,
      text: `${files.length > 1 ? "A .zip of each, with" : "A .zip with"} what the app stored and its attachments. It can't be opened as a file again; Duplicate makes a copy that can.`,
      action: "Export",
      harmless: true,
      done,
    });

  /** Each with its picture, for the question that moves something. */
  const targetsWith = (host: string, targets: ReturnType<typeof moveTargets>) =>
    targets.map(({ folder, ...t }) => ({
      ...t,
      media: folder ? <Picture src={folderPicture(folder, undefined, true)} size={16} /> : <Icon name={placeIcon({ at: "folder", host, folder: "" })} size={16} />,
    }));

  const putBack: Browse["putBack"] = (pressed) => {
    const idOf = (t: TrashedFile) => `trash:${t.key}`;
    const files = pressed.filter((t) => stays({ id: idOf(t) }));
    if (!files.length) return;
    void runOut(files.map(idOf), async () => {
      const stayed: string[] = [];
      const missing: string[] = [];
      let first: unknown;
      let name: string | undefined;
      for (const t of files) {
        made.current.ids.push(`file:${t.key}`);
        try {
          await outOfTrash([t], async () => (name = await alto.files.restore(t.key)));
        } catch (e) {
          if (files.length === 1) throw e;
          // Put back, or deleted for good, in another window since Trash was read.
          if (e instanceof CloudError && e.code === "no-file") missing.push(t.title);
          else stayed.push(t.title), (first ??= e);
        }
      }
      if (stayed.length) throw new Error(`Still in Trash: ${named(stayed)}. ${errorText(first)}`);
      const back = files.length - missing.length;
      say([back && (files.length > 1 ? `Put ${items(back)} back.` : `Put ${files[0]!.title} back${name && name !== files[0]!.title ? ` as ${name}` : ""}.`), missing.length && `Not in Trash any more: ${named(missing)}.`].filter(Boolean).join(" "));
    }, files.length > 1 ? "Couldn't put them all back." : `Couldn't put ${files[0]!.title} back.`);
  };

  const moveTo: Browse["moveTo"] = (entry, to) => {
    if (entry.kind !== "file" && entry.kind !== "folder") return;
    const host = entry.kind === "file" ? entry.file.host : entry.folder.host;
    const move = async () => {
      await (entry.kind === "file" ? alto.files.move(entry.file.key, to, { from: entry.name }) : alto.files.folders.move(host, entry.folder.id, to));
      // From a folder's page the person goes with it, so what they had selected is still there: unless they have gone on meanwhile.
      const is = now.current;
      if (place.at === "folder" && samePlace(is.place, place) && is.selected === entry.id && !is.query.trim()) go({ at: "folder", host, folder: to }, entry.id);
    };
    void run(move, `Couldn't move ${entry.name}.`);
  };

  const addToHome: Browse["addToHome"] = (entry) => {
    if (entry.kind !== "file" && entry.kind !== "folder" && entry.kind !== "app") return;
    (entry.kind === "app" ? alto.files.openInApp(`app-on-home:${entry.app.key}`).then(() => true) : entry.kind === "file" ? alto.files.addToHome(entry.file.key) : alto.files.folders.addToHome(entry.folder.host, entry.folder.id)).then(
      (added) => (say(added ? `${entry.name} is on Home.` : `${entry.name} is on Home already.`), load()),
      (e: unknown) => say(`Couldn't add ${entry.name} to Home. ${errorText(e)}`, true),
    );
  };

  const actions = {
    open(entry: Entry) {
      if (entry.kind === "app" && entry.app.soon) say(`${entry.name} has no build to open yet.`, true);
      else if ("folder" in entry) go({ at: "folder", host: entry.folder.host, folder: entry.folder.id });
      else if (entry.kind === "trashed" && !opensInTrash(entry)) say(`${entry.name} is in Trash. Put it back to open it.${backTo([entry]) ? ` ${backTo([entry])}.` : ""}`, false, { label: "Put back", run: () => putBack([entry.file]) });
      else return alto.files.openInApp(entry.kind === "app" ? entry.app.key : entry.kind === "draft" ? entry.draft.key : entry.kind === "trashed" ? `trashed:${entry.file.key}` : entry.file.key).catch((e: unknown) => cancelled(e) || say(`Couldn't open ${entry.name}. ${errorText(e)}`, true));
    },
    canRename,
    rename(entry: Entry) {
      if (!canRename(entry)) return;
      const was = entry.name;
      const had = entry.kind === "folder" && keepsLooks(index!, entry.folder.host) ? { color: entry.folder.color, icon: entry.folder.icon } : undefined;
      asks({
        kind: "name",
        title: `${had ? "Edit" : "Rename"} ${was}`,
        value: was,
        field: had ? { kind: "folder", look: had } : { kind: "plain" },
        action: had ? "Save" : "Rename",
        failing: `Couldn't ${had ? "save" : "rename"} ${was}.`,
        done: async (name, look = {}) => {
          const change = folderChange({ name: was, ...had }, { name, ...look });
          if (!Object.keys(change).length) return undefined;
          try {
            if (entry.kind === "file") await alto.files.rename(entry.file.key, name, { from: was });
            // Without a name, which the SDK's type doesn't allow for, the folder keeps the one it has.
            else if (entry.kind === "folder") await alto.files.folders.rename(entry.folder.host, entry.folder.id, change.name!, change);
          } catch (e) {
            return errorText(e);
          } finally {
            // Also when it failed: without an answer the new name may be in.
            void load();
          }
          return undefined;
        },
      });
    },
    move(entry: Entry) {
      if (!index || (entry.kind !== "file" && entry.kind !== "folder")) return;
      const at = entry.kind === "file" ? entry.file.host : entry.folder.host;
      asks({
        kind: "move",
        title: `Move ${entry.name}`,
        value: holderOf(index, entry)!.folder,
        // Where it is now is a choice for a draft: moving it there saves it.
        draft: entry.kind === "file" && isDraft(entry.file),
        targets: targetsWith(at, moveTargets(index, at, entry.kind === "folder" ? entry.folder.id : undefined)),
        done: (to) => moveTo(entry, to),
      });
    },
    moveTo,
    remove(entry: Entry) {
      const word = dropWord(entry);
      // A location is removed in Alto's Settings.
      if (!word || !stays(entry)) return;
      const failing = `Couldn't ${word.toLowerCase()} ${entry.name}.`;
      // An app, and a file: Alto asks first, in its own dialog, saying what goes and what stays. A no changes nothing.
      if (entry.kind === "app") {
        const { key, did } = entry.app;
        const gone = async () => {
          await alto.files.openInApp(`remove:${key}`);
          dropTabs((t) => t.file.app.did === did);
          setListed((was) => was && ({ ...was, apps: appsOf(was)?.filter((a) => a.key !== key) } as FileIndex));
        };
        void run(gone, failing);
      } else if (entry.kind === "file") {
        const { key } = entry.file;
        const gone = async () => {
          await (word === "Leave" ? alto.files.openInApp(`leave:${key}`) : alto.files.delete(key, { from: entry.name }));
          went([key]);
        };
        void runOut([entry.id], gone, failing);
      } else if (entry.kind === "folder") void runOut([entry.id], () => alto.files.folders.delete(entry.folder.host, entry.folder.id), failing);
      else if (entry.kind === "trashed") askForever([entry.file], `Couldn't delete ${entry.name}.`);
    },
    moveAll(entries: Entry[]) {
      const to = index && sharedTargets(index, entries);
      if (!to) return;
      const at = new Set(entries.map((e) => holderOf(index, e)!.folder));
      asks({
        kind: "move",
        title: `Move ${items(entries.length)}`,
        value: [...at][0]!,
        // In folders of their own, where the first one is is a choice too, as for a draft.
        draft: at.size > 1 || entries.some((e) => e.kind === "file" && isDraft(e.file)),
        targets: targetsWith(to.host, to.targets),
        done: (folder) => void moveInto(entries.flatMap(carriedOf), to.host, folder),
      });
    },
    removeAll(chosen: Entry[]) {
      const entries = chosen.filter(stays);
      const word = index && dropWordOf(index, entries);
      if (!word) return;
      const failing = `Couldn't ${word.toLowerCase()} them all.`;
      if (word === "Delete forever")
        return askForever(entries.flatMap((e) => (e.kind === "trashed" ? [e.file] : [])), failing);
      const keys = entries.flatMap((e) => (e.kind === "app" ? [e.app.key] : e.kind === "file" ? [e.file.key] : []));
      // The deepest first, so one goes before the one it is in.
      const folders = entries.flatMap((e) => (e.kind === "folder" ? [e.folder] : [])).sort((a, c) => pathTo(index, c.host, c.id).length - pathTo(index, a.host, a.id).length);
      const gone = async () => {
        // Alto asks once for them all; folders after what may be in them, as for one that isn't empty then Alto asks again.
        let still: unknown[] = [];
        // What became of those that didn't go, then of the folders, in Alto's words: they say what is known of each.
        const whys: string[] = [];
        if (keys.length)
          await alto.files.openInApp(`drop:${JSON.stringify(keys)}`).catch((e: unknown) => {
            // Some couldn't be: the others went all the same, and the folders are still to go.
            const left = e instanceof CloudError ? e.details.still : undefined;
            if (!Array.isArray(left)) throw e;
            still = left;
            whys.push(errorText(e));
          });
        went(keys.filter((key) => !still.includes(key)));
        dropTabs((t) => entries.some((e) => e.kind === "app" && e.app.did === t.file.app.did));
        if (!still.length) return each(folders, (d) => d.name, (d) => alto.files.folders.delete(d.host, d.id));
        for (const d of folders) await alto.files.folders.delete(d.host, d.id).catch((e: unknown) => whys.push(cancelled(e) ? `${d.name} stays.` : `${d.name}: ${errorText(e)}`));
        throw new Error(whys.join(" "));
      };
      void runOut(entries.map((e) => e.id), gone, failing);
    },
    putBack,
    // Only what the person was shown goes.
    emptyTrash: () => askForever(trash, "Couldn't empty Trash.", true),
    homeAll: (entries: Entry[], on: boolean) =>
      void run(async () => {
        await each(entries, (e) => e.name, (e) => {
          if (e.kind === "app") return alto.files.openInApp(`${on ? "app-on-home" : "app-off-home"}:${e.app.key}`);
          if (e.kind === "file") return on ? alto.files.addToHome(e.file.key) : alto.files.openInApp(`off-home:file:${e.file.key}`);
          if (e.kind === "folder") return on ? alto.files.folders.addToHome(e.folder.host, e.folder.id) : alto.files.openInApp(`off-home:folder:${e.folder.host}:${e.folder.id}`);
        }, leaves((e) => e.id));
        say(on ? `${items(entries.length)} on Home.` : `${items(entries.length)} removed from Home.`);
      }, `Couldn't ${on ? "add" : "remove"} them all.`),
    forkAll: (files: IndexedFile[]) =>
      run(async () => {
        await each(files, (f) => f.title, async (f) => void made.current.copies.push({ did: f.app.did, title: await alto.files.fork(f.key, { from: f.title }) }), leaves(fileId));
        say(`Duplicated ${items(files.length)}.`);
      }, "Couldn't duplicate them all."),
    // Alto says that each is under way, and how it ended.
    downloadAll: (files: IndexedFile[]) => askExport(files, () => run(() => each(files, (f) => f.title, (f) => alto.files.openInApp(`download:${f.key}`), leaves(fileId)), "Couldn't export them all.")),
    copyLinks(files: IndexedFile[]) {
      // Their addresses now, as for one (copyLink).
      const urls = files.flatMap(({ key }) => index?.files.find((f) => f.key === key)?.url ?? []);
      if (!urls.length) return say("They have no addresses now.", true);
      copyText(urls.join("\n")).then(() => say(urls.length > 1 ? `${urls.length} file addresses copied. They open for people the files are shared with.` : "File address copied. It opens for people the file is shared with."), () => say(urls.join(" ")));
    },
    forkApp: ({ key, name }: Parameters<Browse["forkApp"]>[0]) => void run(() => alto.files.openInApp(`fork:${key}`), `Couldn't fork ${name}.`),
    // Alto says that it is under way, and how it ended.
    download: (f: IndexedFile) => askExport([f], () => void alto.files.openInApp(`download:${f.key}`).catch((e: unknown) => say(`Couldn't export ${f.title}. ${errorText(e)}`, true))),
    share: (f: IndexedFile) => void alto.files.share(f.key).catch((e: unknown) => say(`Couldn't share ${f.title}. ${errorText(e)}`, true)),
    copyLink(listed: IndexedFile) {
      // Its address now: the list may have changed under an open menu (a folder renamed).
      const f = index?.files.find((x) => x.key === listed.key);
      if (!f?.url) return say(`${listed.title} has no address now.`, true);
      // Where the clipboard is refused, the link is shown to copy by hand.
      copyText(f.url).then(() => say("File address copied. It opens for people the file is shared with."), () => say(f.url!));
    },
    async fork(f: IndexedFile, into?: string) {
      try {
        const title = await alto.files.fork(f.key, { from: f.title, ...(into ? { into } : {}) });
        made.current.copies.push({ did: into ?? f.app.did, title });
        say(into ? `${title} is in your fork of ${f.forks?.find((x) => x.did === into)?.name ?? f.app.name}.` : `Made ${title}.`);
      } catch (e) {
        if (!cancelled(e)) say(`Couldn't ${into ? "fork" : "duplicate"} ${f.title}. ${errorText(e)}`, true);
      }
      await load();
    },
    closeWeb: (f: IndexedFile) => void run(() => alto.files.closeOpenWeb(f.key), `Couldn't close ${f.title} to the web.`),
    addToHome,
    offHome(entry: Entry) {
      if (entry.kind !== "file" && entry.kind !== "folder" && entry.kind !== "app") return;
      alto.files.openInApp(entry.kind === "app" ? `app-off-home:${entry.app.key}` : `off-home:${entry.kind === "file" ? `file:${entry.file.key}` : `folder:${entry.folder.host}:${entry.folder.id}`}`).then(
        () => (say(`${entry.name} removed from Home`, false, { label: "Undo", run: () => addToHome(entry) }), load()),
        (e: unknown) => say(`Couldn't remove ${entry.name} from Home. ${errorText(e)}`, true),
      );
    },
    pin(entry: Entry, on: boolean) {
      const keep = (yes: boolean) => setListed((was) => was && withPin(was, entry.id, yes));
      keep(on);
      alto.files.openInApp(`${on ? "favorite" : "unfavorite"}:${entry.id}`).catch((e: unknown) => {
        keep(!on);
        say(`Couldn't ${on ? "pin" : "unpin"} ${entry.name}. ${errorText(e)}`, true);
      });
    },
    newFolder:
      keeps &&
      (() => {
        // On a page that wouldn't show it, it says where it goes, and goes there.
        const there: Place = { at: "folder", host: keeps.id, folder: folderOn(keeps) };
        const here = place.at === "library" || samePlace(place, there);
        const n = asks({
          kind: "name",
          title: here ? "New folder" : `New folder on ${keeps.label}`,
          value: "Untitled folder",
          field: keepsLooks(index!, keeps.id) ? { kind: "folder", look: {} } : { kind: "plain" },
          action: "Create",
          failing: "Couldn't make the folder.",
          done: async (name, look) => {
            try {
              const { id } = await alto.files.folders.create(keeps.id, name, there.folder, look);
              made.current.ids.push(folderId(keeps.id, id));
              await load();
              if (now.current.ask?.n === n) go(here ? place : there, folderId(keeps.id, id));
            } catch (e) {
              return errorText(e);
            }
            return undefined;
          },
        });
      }),
    // The shell's New dialog, there: the person picks the app, and the file opens in it.
    newFile:
      takes &&
      (() => {
        made.current.since = Math.min(made.current.since, Date.now());
        void run(() => alto.files.newFile(takes.id, folderOn(takes)), "Couldn't make the file.");
      }),
    askFeed: ((app, value, done) =>
      asks({
        kind: "name",
        title: "Custom feed URL",
        value,
        field: {
          kind: "feed",
          about: `${app.name} gets its updates from this feed instead. Alto still checks that they are signed by its publisher.`,
          placeholder: "https://example.com/app/updates.json",
        },
        action: "Use feed",
        failing: `Couldn't use that feed for ${app.name}.`,
        done: (url) => done(url).then(() => undefined, errorText),
      })) satisfies Browse["askFeed"],
    askLimit: ((app, value, done) =>
      asks({
        kind: "name",
        title: "Custom spend limit",
        value,
        field: { kind: "dollars", about: customLimitText(app.name), placeholder: "10" },
        action: "Set limit",
        failing: `Couldn't set a spend limit for ${app.name}.`,
        done: (dollars) => done(typedDollars(dollars)).then(() => undefined, errorText),
      })) satisfies Browse["askLimit"],
    newApp: () => void alto.files.openInApp("app:new").catch((e: unknown) => say(`Couldn't start a new app. ${errorText(e)}`, true)),
    // The shell goes to that server's sign-in, and comes back here with it added.
    newLocation:
      index && place.at === "library" && addsLocations(index)
        ? () =>
            asks({
              kind: "name",
              title: "Add location",
              value: "",
              field: { kind: "location", about: "Connect a server that runs Alto. You'll sign in there, then its files show up in Library." },
              action: "Continue",
              failing: "Couldn't add the location.",
              done: async (address) => {
                try {
                  await alto.files.openInApp(`location:${address}`);
                  await load();
                } catch (e) {
                  return errorText(e);
                }
              },
            })
        : undefined,
  };

  return { ask, closeAsk: () => setAsk((now) => (now === ask ? undefined : now)), actions };
}
