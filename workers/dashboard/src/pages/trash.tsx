// Trash (/trash): the files the person deleted, and their agent sessions that ended, each with its days left, a page of the shell's own as well
// as a place in Browse. A row has Put back and Delete forever; Empty Trash deletes them all. Only the Alto cloud keeps a
// Trash, for 30 days. "trash" is a reserved handle.
import { daysLeft, goesForGood, sharesAgain, TRASH_ABOUT } from "alto-ui/files";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { FileName, Name, extOf } from "../components/file-name";
import { AppIcon } from "../components/app-icon";
import { Button, IconButton, ghostButton } from "../components/button";
import { ConfirmDialog } from "../components/home-sheets";
import { Menu, MenuItem } from "../components/menu";
import { Skeleton, SkeletonReveal } from "../components/skeleton-reveal";
import { alone, errorLine, pageGrows } from "../components/looks";
import { dropCloudTreeCache } from "../files/listing/cloud-cache";
import { useAccount } from "../account/session";
import { loadTrash, SESSIONS_UNREAD } from "../files/listing/tree";
import { purgeAt } from "../../../../packages/protocol/src/live-workers";
import { failed } from "../shell/panels/say";
import { endedWhy } from "../agents/sessions/session-client";
import type { TrashFile } from "../files/trash/entries";
import { onTrashChanged, purgeFiles, restoreFile } from "../files/trash/actions";

/** How often a Trash that shows is read again: a file may be put back on another device. */
const READ_MS = 30_000;

export function Trash() {
  const [files, setFiles] = useState<TrashFile[] | Error>();
  /** The agent sessions in Trash couldn't be read: what shows is the files alone. */
  const [unread, setUnread] = useState(false);
  const [again, setAgain] = useState(0);
  /** What Delete forever, or Empty Trash (`all`), asks about first: the files listed as it was pressed, and only those go. */
  const [asking, setAsking] = useState<{ files: TrashFile[]; all: boolean } | null>(null);
  /** While files go, the list stays as it was asked about; it is read again once they went. */
  const deleting = useRef(false);
  useEffect(() => {
    let stale = false;
    let turn = 0;
    // `quiet`: nobody asked for this read, so when it fails what is listed stays.
    const read = (quiet: boolean) => {
      const mine = ++turn;
      void loadTrash().then(
        ({ trash: list, sessionsUnread }) => {
          if (stale || mine !== turn) return;
          setUnread(!!sessionsUnread);
          setFiles(list.sort((a, b) => b.deleted - a.deleted));
          // All it asks about were put back, or deleted, elsewhere: there is nothing to ask any more. Else it stays as asked.
          setAsking((a) => (a?.files.some((f) => list.some((t) => t.key === f.key && t.deleted === f.deleted)) ? a : null));
        },
        (e: unknown) => !stale && mine === turn && setFiles((had) => (quiet && Array.isArray(had) ? had : e instanceof Error ? e : new Error(String(e)))),
      );
    };
    const afresh = () => {
      if (document.visibilityState !== "visible" || deleting.current) return;
      dropCloudTreeCache();
      read(true);
    };
    read(false);
    const off = onTrashChanged(afresh);
    const timer = setInterval(afresh, READ_MS);
    window.addEventListener("focus", afresh);
    return () => {
      stale = true;
      off();
      clearInterval(timer);
      window.removeEventListener("focus", afresh);
    };
  }, [again]);
  const changed = () => setAgain((n) => n + 1);
  const list = Array.isArray(files) ? files : [];
  // Its row goes at once, not only once the list is read anew: pressed again meanwhile, a file would be restored twice (restoreFile).
  const putBack = (file: TrashFile) =>
    void restoreFile(file).then(() => {
      setFiles((had) => (Array.isArray(had) ? had.filter((t) => t.key !== file.key) : had));
      changed();
    }, failed);
  const guest = useAccount().status === "signed-out";
  return (
    // A column down the middle, as Explore's is.
    <div className={`trash ${pageGrows} @container flex-1 min-w-0 box-border w-full max-w-252 mx-auto pt-12 px-6 pb-[var(--corner-room)] text-body leading-body max-desk:pt-6 max-[360px]:px-4`}>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="m-0 text-title-lg leading-8 font-medium tracking-[-0.01em]">Trash</h1>
          <p className="mt-1 mx-0 mb-0 text-muted-foreground text-pretty">{guest ? "With an account, what you delete waits here for 30 days. Signed out, it's deleted for good right away." : TRASH_ABOUT}</p>
        </div>
        {list.length > 0 && (
          <Button className="secondary" onClick={() => setAsking({ files: list, all: true })}>
            Empty Trash
          </Button>
        )}
      </div>
      <div className="mt-8">
        {files instanceof Error ? (
          <p className={errorLine} role="alert">
            {files.message}{" "}
            <button type="button" className={ghostButton} onClick={changed}>
              Try again
            </button>
          </p>
        ) : (
          <>
          {unread && (
            <p className={`${errorLine} mt-0 mb-4`} role="alert">
              {SESSIONS_UNREAD}{" "}
              <button type="button" className={ghostButton} onClick={changed}>
                Try again
              </button>
            </p>
          )}
          <SkeletonReveal loading={!files} skeleton={<RowsSkeleton />}>
            {!files || (unread && !list.length) ? null : list.length ? (
              <ul className="grid grid-cols-2 gap-x-8 gap-y-1 @max-[640px]:grid-cols-1 m-0 p-0 list-none [&>li]:min-w-0" aria-label="In Trash">
                {list.map((t) => {
                  const again = sharesAgain([t]);
                  return (
                    <li key={t.key} className="flex flex-wrap content-start items-center gap-x-3 py-1.5 [--icon:40px]">
                      <AppIcon name={t.app.name} icon={t.app.icon} appKey={t.app.key} />
                      <span className="flex-1 min-w-0 flex flex-col [&>span]:truncate">
                        <span className="text-body leading-body font-medium">{t.session ? <Link className="text-inherit no-underline hover:underline" to={`/agents/${t.key}`}><Name>{t.title}</Name></Link> : <FileName name={t.title} ext={extOf(t)} />}</span>
                        <span className="text-ui leading-ui text-muted-foreground">{`${t.app.name}${t.why ? ` · Ended: ${endedWhy(t.why)}` : ""} · ${daysLeft(purgeAt(t.deleted))} left`}</span>
                      </span>
                      <More file={t} onRestore={() => putBack(t)} onPurge={() => setAsking({ files: [t], all: false })} />
                      {again && <p className="m-0 basis-full pl-13 text-ui leading-ui text-muted-foreground text-pretty">{again}</p>}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className={alone}>
                <p>Trash is empty.</p>
              </div>
            )}
          </SkeletonReveal>
          </>
        )}
      </div>
      {asking && (
        <ConfirmDialog
          key={asking.all ? "all" : asking.files[0]!.key}
          {...goesForGood(asking.files, asking.all)}
          busy="Deleting"
          onClose={() => setAsking(null)}
          onConfirm={async () => {
            deleting.current = true;
            try {
              await purgeFiles(asking.files);
            } catch (e) {
              failed(e);
            }
            deleting.current = false;
            setAsking((now) => (now === asking ? null : now));
            changed();
          }}
        />
      )}
    </div>
  );
}

/** At a deleted file's end: put it back, or delete it forever. */
function More({ file, onRestore, onPurge }: { file: TrashFile; onRestore: () => void; onPurge: () => void }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button className="secondary" onClick={onRestore} aria-label={`Put back ${file.title}`}>
        Put back
      </Button>
      <IconButton ref={trigger} size="sm" icon="more-horizontal" label={`More for ${file.title}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} />
      {open && (
        <Menu label={file.title} anchor={trigger.current} align="end" onClose={() => setOpen(false)}>
          <MenuItem icon="delete-02" danger onClick={onPurge}>
            Delete forever
          </MenuItem>
        </Menu>
      )}
    </>
  );
}

/** The rows while they are read, in their own shape. */
const RowsSkeleton = () => (
  <ul className="grid grid-cols-2 gap-x-8 gap-y-1 @max-[640px]:grid-cols-1 m-0 p-0 list-none">
    {[72, 96, 64, 88].map((w) => (
      <li key={w} className="flex items-center gap-3 py-1.5">
        <Skeleton width={40} height={40} radius={10} />
        <span className="flex flex-col gap-2">
          <Skeleton width={w} />
          <Skeleton width={w + 80} />
        </span>
      </li>
    ))}
  </ul>
);
