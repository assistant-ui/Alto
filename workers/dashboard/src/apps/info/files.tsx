import { useRef, useState } from "react";
import { FileName, extOf } from "../../components/file-name";
import { AppIcon } from "../../components/app-icon";
import { Icon } from "../../components/icon";
import { Menu, MenuItem } from "../../components/menu";
import { ago } from "alto-ui/ago";
import { formatSize } from "alto-ui/files";
import { useMinute } from "alto-ui/use-minute";
import { type AppSummary, type InstalledApp } from "../records/model";
import { getApp } from "../records/store";
import { stillComing, unlisted, type FileTree } from "../../files/listing/tree";
import { hostsThat } from "../../files/listing/use-files";
import { setOpenWeb } from "../../files/sharing/open-web";
import { setStorage } from "../../runtime/capabilities/storage";
import { gb } from "../../../../cloud/files/storage/blobs";
import { appInfoMore, newAppCard, newAppCards } from "../../components/looks";
import { fileLocation, hostInSentence } from "../../files/location";
import type { HomeFile } from "../../files/listing/entries";
import { aboutRow, aboutProblem, message } from "./parts";

// Files

/** A file's line under its name: where it is stored, its size when known, and when it was last opened. */
function fileMeta(f: Pick<HomeFile, "host" | "role" | "liveFile" | "workspace" | "size" | "at">): string {
  return [fileLocation(f), f.size !== undefined && formatSize(f.size), f.at !== undefined && ago(f.at)].filter(Boolean).join(" · ");
}

/** The app's files on this device and every host, newest first: what Home's file list was, per app. */
export interface AppFilesProps {
  /** The files so far (use-files.ts): undefined until any are read. The hosts in its `states` aren't all in it. */
  tree: FileTree | Error | undefined;
  onOpen: (f: HomeFile) => void;
  onNew: () => void;
}

/** What its owner can take back on a file here, each run on the file's LiveWorker: that it is open to the web, and its extra room. */
const UNDOES = {
  web: { on: () => "Open to the web", does: "Close to the web", failed: "Couldn't close it", run: (full: InstalledApp, id: string) => setOpenWeb(full, id, false) },
  // More room for its files: taking it back deletes nothing; the app can't add more until it is under 1 GB again.
  room: { on: (f: HomeFile) => `Room for ${gb(f.storage!)} of files`, does: "Take back extra room", failed: "Couldn't take it back", run: (full: InstalledApp, id: string) => setStorage(full, id, 0) },
};

type Undo = keyof typeof UNDOES;

/**
 * The files there are, each to open; at a card's corner, what its owner can take back. Only for an app the person
 * keeps files in (`keeps`): of any other, just what there is something to take back on, if anything.
 */
export function Held({ app, files: all, tree, onOpen, keeps }: { app: AppSummary; files: HomeFile[]; keeps: boolean } & Pick<AppFilesProps, "tree" | "onOpen">) {
  useMinute();
  const failed = tree instanceof Error ? tree.message : undefined;
  const listed = tree instanceof Error ? undefined : tree;
  const loading = hostsThat(listed, "loading").filter((host) => stillComing(listed!, host, app.bundleId));
  const missing = unlisted(listed, app.bundleId);
  const whole = listed && !loading.length && !missing;
  /** What was taken back here, a file's key and which: gone from its card at once. */
  const [undone, setUndone] = useState<string[]>([]);
  const [problem, setProblem] = useState<string>();
  const undo = async (file: HomeFile, which: Undo) => {
    setProblem(undefined);
    try {
      const full = await getApp(app.id);
      if (!full || !file.liveWorker) throw new Error("This app isn't on this device.");
      await UNDOES[which].run(full, file.liveWorker);
      setUndone((was) => [...was, `${file.key} ${which}`]);
    } catch (e) {
      setProblem(`${UNDOES[which].failed}: ${message(e)}`);
    }
  };
  const takes = (f: HomeFile) =>
    (["web", "room"] as Undo[]).filter((which) => f.role === "owner" && (which === "web" ? f.openWeb : f.storage !== undefined) && !undone.includes(`${f.key} ${which}`));
  const files = keeps ? all : all.filter((f) => takes(f).length > 0);
  if (!keeps && !files.length && !problem) return null;
  return (
    <section>
      <h4>
        {/* No count while there may be more, or some couldn't be listed. */}
        Files {whole && <span>{files.length}</span>}
      </h4>
      {problem && (
        <p className={aboutProblem} role="alert">
          {problem}
        </p>
      )}
      {keeps && failed && <p className={aboutRow}>Couldn't list the files: {failed}</p>}
      {keeps && !failed && (!listed || loading.length > 0) && <p className={aboutRow} role="status">Loading files{loading.length > 0 && ` on ${new Intl.ListFormat("en").format(loading.map(hostInSentence))}`}…</p>}
      {keeps && missing && <p className={aboutRow}>{files.length ? "Some files aren't here: " : ""}{missing}</p>}
      {files.length === 0 ? (
        keeps && whole && <p className={aboutRow}>No files yet. New file starts one.</p>
      ) : (
        <ul className={newAppCards} aria-label={`${app.name} files`}>
          {files.map((f) => {
            const on = takes(f);
            return (
              <li key={f.key} data-host={f.host}>
                <button type="button" onClick={() => onOpen(f)}>
                  <span className={newAppCard} aria-hidden>
                    <AppIcon name={app.name} icon={app.icon} appKey={app.key} />
                  </span>
                  <FileName name={f.title} ext={extOf(f)} />
                  <small>{fileMeta(f)}</small>
                  {on.map((which) => (
                    <small key={which}>{UNDOES[which].on(f)}</small>
                  ))}
                </button>
                {on.length > 0 && <FileMore file={f} items={on.map((which) => ({ label: UNDOES[which].does, run: () => void undo(f, which) }))} />}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** At a file's card's corner: what else can be done with it. */
function FileMore({ file, items }: { file: HomeFile; items: { label: string; run: () => void }[] }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button ref={trigger} type="button" className={appInfoMore} aria-label={`More for ${file.title}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="more-horizontal" />
      </button>
      {open && (
        <Menu label={file.title} anchor={trigger.current} align="end" onClose={() => setOpen(false)}>
          {items.map((item) => (
            <MenuItem key={item.label} onClick={item.run}>
              {item.label}
            </MenuItem>
          ))}
        </Menu>
      )}
    </>
  );
}
