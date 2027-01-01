import { Button, cn, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "alto-ui";
import { BookOpen, ChevronDown, Download, File as FileIcon, FilePlus, Folder, FolderUp, GitBranch, Pencil, Plus, Upload } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { asText } from "../shared/content";
import { isRetryable } from "alto-ui/retry";
import { Boundary } from "alto-ui/boundary";
import { hasMarks, showMarks } from "alto-ui/hidden-marks";
import { When } from "./ui";
import { About } from "./about";
import { BranchPicker } from "./branch-picker";
import { bytesOf, changes, draftSoon, enc, put } from "./changes";
import { CloneMenu } from "./clone-view";
import { baseName, committed, head, oidAt, parentDir } from "./committed";
import { Crumbs } from "./crumbs";
import { linkNote, NotHere, SHOW_MAX } from "./file-view";
import { imports } from "./import-export";
import { LatestLine } from "./latest-line";
import { isMarkdown, Markdown, Plain } from "./markdown-view";
import { go, inCode, openCommit, openPath, openView } from "./navigation";
import { repo } from "./repository";
import { branchNames, canWrite, meta, setCreating, setEditing, type Status } from "./state";
import { Box, Grow, hint, IconButton, ITEM_CLICK, LINK, LIST, Marks, NOTE, PAGE, Rows, STATUS_TEXT, StatusWord, TOOLBAR } from "./ui";

const README = /^readme(\.(md|markdown|mdown|txt|rst))?$/i;

// --- Code: a folder

interface Row {
  name: string;
  path: string;
  folder: boolean;
  status?: Status;
}

/** A folder's rows: the committed tree with the changes laid over it, folders first. */
export async function listing(dir: string): Promise<Row[]> {
  const rows = new Map<string, Row>();
  for (const e of (await committed(dir)).values()) {
    if (e.type !== "commit") rows.set(e.name, { name: e.name, path: e.path, folder: e.type === "tree" });
  }
  const prefix = dir ? `${dir}/` : "";
  for (const [p, data] of changes) {
    if (!p.startsWith(prefix)) continue;
    const rest = p.slice(prefix.length);
    const slash = rest.indexOf("/");
    if (slash >= 0) {
      const name = rest.slice(0, slash);
      if (!rows.has(name)) rows.set(name, { name, path: prefix + name, folder: true, status: "added" });
    } else {
      rows.set(rest, { name: rest, path: p, folder: false, status: data === null ? "deleted" : rows.has(rest) ? "modified" : "added" });
    }
  }
  return [...rows.values()].sort((a, b) => (a.folder === b.folder ? a.name.localeCompare(b.name) : a.folder ? -1 : 1));
}

function AddMenu({ at, dir }: { at: string | undefined; dir: string }) {
  if (!canWrite) return null;
  const into = dir ? ` into ${showMarks(dir)}/` : "";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" aria-label="Add file">
          <Plus />
          <span className="max-sm:hidden">Add file</span>
          <ChevronDown className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-52">
        <DropdownMenuItem onSelect={() => void go(() => setCreating(dir))}>
          <FilePlus />
          Create new file
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void imports.files(at, dir)}>
          <Upload />
          {`Upload files${into}`}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void imports.folder(at, dir)}>
          <FolderUp />
          {`Upload a folder${into}`}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void imports.zip(at, dir)}>
          <Download />
          {`Upload a .zip${into}`}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Each file's and folder's last commit, filled in as they come. */
function useLastCommits(dir: string) {
  const at = head;
  const [last, setLast] = useState<Awaited<ReturnType<typeof repo.lastCommits>>>({});
  useEffect(() => {
    if (at) void repo.lastCommits(at, dir).then(setLast, () => {});
  }, [at, dir]);
  return last;
}

function Files({ dir, rows }: { dir: string; rows: Row[] }) {
  const last = useLastCommits(dir);
  const row = (name: ReactNode, open: () => void, msg: ReactNode, time: ReactNode, st?: Status) => (
    <li className={cn("grid min-h-row grid-cols-[minmax(0,14rem)_minmax(0,1fr)_auto] items-center gap-4 px-4 py-1.5 max-sm:grid-cols-[minmax(0,1fr)_auto]", ITEM_CLICK)} onClick={(e) => !(e.target as Element).closest("button") && open()}>
      {name}
      <span className={cn("min-w-0 truncate", NOTE, "max-sm:hidden")}>{msg}</span>
      <span className={cn(NOTE, "text-right", st && "sm:hidden")}>{time}</span>
    </li>
  );
  return (
    <ul aria-label={dir ? `Files in ${showMarks(dir)}` : "Files"} className={LIST}>
      {dir &&
        row(
          <span className="flex items-center gap-2.5">
            <Folder className="size-4 shrink-0 fill-brand/15 text-brand" />
            <button type="button" aria-label="Up to the parent folder" className={LINK} onClick={() => openPath(parentDir(dir), false)}>
              ..
            </button>
          </span>,
          () => openPath(parentDir(dir), false),
          "",
          "",
        )}
      <Rows
        of={rows}
        name={(r) => r.name}
        more={(button) => <li className="px-2 py-1.5">{button}</li>}
        row={(r) => {
          // A file may be named "constructor", which every object has.
          const info = r.status || !Object.hasOwn(last, r.name) ? undefined : last[r.name];
          const Icon = r.folder ? Folder : FileIcon;
          // A folder made by hand can have a file named "a/b" in one piece. Its path is that of b in the folder a: opened or deleted, that would be the one.
          const odd = r.name.includes("/");
          const open = () => !odd && openPath(r.path, !r.folder);
          return row(
            <span className="flex min-w-0 items-center gap-2.5">
              <Icon className={cn("size-4 shrink-0", r.folder ? "fill-brand/15 text-brand" : "text-muted-foreground")} />
              <button type="button" title={odd ? "Forge can't open a file with this name" : showMarks(r.path)} className={cn(LINK, "truncate", r.status && STATUS_TEXT[r.status], r.status === "deleted" && "line-through")} disabled={odd} onClick={open}>
                {showMarks(r.name)}
              </button>
            </span>,
            open,
            r.status ? (
              <>
                <StatusWord status={r.status} />, not committed
              </>
            ) : info ? (
              <button type="button" title={showMarks(info.subject)} className={cn(LINK, "hover:text-foreground")} onClick={() => openCommit(info.oid)}>
                {showMarks(info.subject) || "(no message)"}
              </button>
            ) : (
              ""
            ),
            info ? <When ms={info.time} there={info.there} /> : r.status ? <StatusWord status={r.status} /> : "",
            r.status,
          );
        }}
      />
    </ul>
  );
}

export async function folderView(dir: string, unasked = false): Promise<ReactNode> {
  const at = head;
  const rows = await listing(dir);
  const root = !dir;
  if (!rows.length && dir)
    return (
      <div className={PAGE}>
        <div className={TOOLBAR}>
          <BranchPicker />
          <Crumbs p={dir} file={false} />
        </div>
        <NotHere p={dir} />
      </div>
    );
  const readme = rows.find((r) => !r.folder && r.status !== "deleted" && README.test(r.name));
  const content = (
    <div className="grid min-w-0 content-start gap-4">
      <div className={TOOLBAR}>
        <BranchPicker />
        {root ? (
          <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => openView("branches")}>
            <GitBranch />
            <span>
              <strong className="text-foreground">{branchNames.length}</strong>
              {branchNames.length === 1 ? " Branch" : " Branches"}
            </span>
          </Button>
        ) : (
          <Crumbs p={dir} file={false} />
        )}
        <Grow />
        <AddMenu at={at} dir={dir} />
        {root && <CloneMenu />}
      </div>
      <Box
        head={
          <Boundary of={head} instead={<span className={NOTE}>This couldn't be shown.</span>}>
            <LatestLine target={dir} />
          </Boundary>
        }
      >
        <Boundary of={rows}>
          <Files dir={dir} rows={rows} />
        </Boundary>
      </Box>
      {readme
        ? await readmeBox(readme.path).catch((e) => {
            // The README they are reading stays (render()).
            if (unasked && isRetryable(e)) throw e;
            return <Box label="README" head={<span className="font-medium">README</span>}>{hint("This couldn't be read.")}</Box>;
          })
        : root && canWrite && <AddReadme at={at} />}
    </div>
  );
  if (!root) return <div className={PAGE}>{content}</div>;
  return (
    <div className={PAGE}>
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_18rem]">
        {content}
        <Boundary of={head}>
          <About readmePath={readme?.path} />
        </Boundary>
      </div>
    </div>
  );
}

async function readmeBox(p: string): Promise<ReactNode> {
  const [data, there] = await Promise.all([bytesOf(p), committed(parentDir(p))]);
  const text = data ? asText(data) : undefined;
  if (text === undefined) return null;
  return (
    <Box
      label="README"
      head={
        <>
          <span className="flex items-center gap-2 font-medium">
            <BookOpen className="size-4" />
            README
          </span>
          <Grow />
          {canWrite && <IconButton icon={Pencil} label={showMarks(`Edit ${baseName(p)}`)} onClick={() => void go(() => (inCode(p, true), setEditing(true)))} />}
        </>
      }
    >
      {linkNote(there, p, data)}
      {data!.length > SHOW_MAX ? (
        hint("Too large to show here.")
      ) : isMarkdown(p) ? (
        <Boundary of={text}>
          <Markdown text={text} p={p} />
        </Boundary>
      ) : (
        <>
          {hasMarks(text) && <Marks />}
          <Plain text={text} />
        </>
      )}
    </Box>
  );
}

export async function startWithReadme(at: string | undefined) {
  put("README.md", enc(`# ${meta.name}\n`), await oidAt(at, "README.md"));
  draftSoon();
  void go(() => (inCode("README.md", true), setEditing(true)));
}

const AddReadme = ({ at }: { at: string | undefined }) => (
  <Box className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 text-muted-foreground">
    <p>Add a README to say what this repository is for and how to use it.</p>
    <Button variant="outline" size="sm" onClick={() => void startWithReadme(at)}>
      Add a README
    </Button>
  </Box>
);
