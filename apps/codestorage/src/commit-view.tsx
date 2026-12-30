import { Button, cn } from "alto-ui";
import { ChevronLeft, ChevronRight, Copy } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { DiffRows, LineCounts } from "alto-ui/diff";
import { openAtFirst } from "alto-ui/diff-counts";
import { errorText } from "alto-ui/error-text";
import { fileDiff } from "./file-diff";
import { isSubmodule, madeBy, madeThere, type Commit, type FileChange } from "../shared/history";
import { Boundary } from "alto-ui/boundary";
import { showMarks } from "alto-ui/hidden-marks";
import { Avatar, plural, When, whoOf } from "./ui";
import { go, openCommit } from "./navigation";
import { repo } from "./repository";
import { copy } from "./say";
import { setShownCommit } from "./state";
import { BOX, Box, BOX_HEAD, Grow, hint, IconButton, LINK, Mark, META, PAGE, Rows, SHA, TOOLBAR } from "./ui";

// --- Commits

/** Five squares, green for added lines and red for deleted, as a quick read of how big a change is. */
function DiffBlocks({ add, del }: { add: number; del: number }) {
  const total = add + del;
  const green = total ? Math.round((add / total) * 5) : 0;
  const red = total ? Math.min(5 - green, Math.max(del ? 1 : 0, Math.round((del / total) * 5))) : 0;
  return (
    <span aria-hidden className="flex gap-px">
      {Array.from({ length: 5 }, (_, i) => (
        <span key={i} className={cn("size-2 rounded-[2px]", i < green ? "bg-emerald-500" : i < green + red ? "bg-red-500" : "bg-foreground/[0.1]")} />
      ))}
    </span>
  );
}

/**
 * A changed file's box: its lines added and removed (changesIn counts them), or what it is when it has no lines (binary,
 * a submodule), and its diff, made once it's open.
 */
function FileBox({ f, oid, startOpen }: { f: FileChange; oid: string; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const lineless = f.binary ? "binary" : isSubmodule(f) ? "submodule" : undefined;
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className={cn(BOX, "group")}>
      <summary className={cn(BOX_HEAD, "cursor-pointer list-none [&::-webkit-details-marker]:hidden group-not-open:border-b-0")}>
        <ChevronRight className="size-3.5 text-muted-foreground transition-transform group-open:rotate-90" />
        {lineless ? (
          <span className="font-mono text-meta text-muted-foreground">{lineless}</span>
        ) : (
          f.add !== undefined &&
          f.del !== undefined && (
            <>
              <LineCounts add={f.add} del={f.del} className="font-mono text-meta" />
              <DiffBlocks add={f.add} del={f.del} />
            </>
          )
        )}
        <span className="min-w-0 flex-1 truncate font-mono text-meta font-medium">{showMarks(f.path)}</span>
        <Mark st={f.status} />
      </summary>
      {open && (
        <Boundary of={f}>
          <FileDiff f={f} oid={oid} />
        </Boundary>
      )}
    </details>
  );
}

/** An open box's diff: read, made and drawn once it opens, in a task of its own, again if it's closed and opened. */
function FileDiff({ f, oid }: { f: FileChange; oid: string }) {
  const [body, setBody] = useState<ReactNode>();
  useEffect(() => {
    let live = true;
    // Drawn as soon as it's made (flushSync), not with every other box's diff made before React's next render.
    fileDiff(f, (blob) => repo.readBlob(blob, oid)).then(
      (d) => live && flushSync(() => setBody(typeof d === "string" ? hint(d) : <DiffRows lines={d} />)),
      (e: unknown) => live && setBody(hint(`This file couldn't be read: ${errorText(e)}`)),
    );
    return () => {
      live = false;
    };
    // The change's own fields: a page made again (render()) brings the same change as a new object.
  }, [f.path, f.before, f.after, f.status, oid]);
  return body ?? hint("Loading…");
}

/** Who made a commit, and when. */
function By({ c }: { c: Commit }) {
  const a = madeBy(c);
  return (
    <>
      <Avatar name={a.name} email={a.email} />
      <span className="font-medium text-foreground" title={showMarks(a.email)}>
        {whoOf(a)}
      </span>
      <span>
        committed <When ms={a.time} there={madeThere(c)} />
      </span>
    </>
  );
}

export async function commitView(oid: string): Promise<ReactNode> {
  const c = await repo.readCommit(oid);
  const files = await repo.changesIn(oid);
  const open = openAtFirst(files);
  const [subject, ...rest] = c.commit.message.trim().split("\n");
  const body = rest.join("\n").trim();
  const parents = c.commit.parent;
  return (
    <section aria-label="Commit" className={PAGE}>
      <div className={TOOLBAR}>
        <Button variant="ghost" size="sm" className="-ml-2 text-muted-foreground" onClick={() => void go(() => setShownCommit(undefined))}>
          <ChevronLeft />
          Commits
        </Button>
      </div>
      <Box>
        <div className="grid gap-2 px-4 py-4">
          <h2 className="text-title [overflow-wrap:anywhere]">{showMarks(subject!) || "(no message)"}</h2>
          {body && <pre className="font-sans text-body [overflow-wrap:anywhere] whitespace-pre-wrap text-muted-foreground">{showMarks(body)}</pre>}
        </div>
        <div className={cn(META, "border-t border-foreground/[0.06] bg-foreground/[0.02] px-4 py-2.5")}>
          <Boundary of={c} instead={<span>Its author couldn't be shown.</span>}>
            <By c={c} />
          </Boundary>
          <Grow />
          <span className="flex items-center gap-1">
            {parents.length ? `${plural(parents.length, "parent")} ` : "No parent"}
            {parents.map((p) => (
              <button key={p} type="button" className={cn(LINK, SHA, "text-foreground")} onClick={() => openCommit(p)}>
                {p.slice(0, 7)}
              </button>
            ))}
          </span>
          <span className="flex items-center gap-1">
            commit <code className={cn(SHA, "text-foreground max-sm:break-all")}>{oid}</code>
            <IconButton icon={Copy} label="Copy the full commit id" onClick={() => void copy(oid, "commit id")} />
          </span>
        </div>
      </Box>
      <p className="text-muted-foreground">
        {"Showing "}
        <strong className="text-foreground">{plural(files.length, "changed file")}</strong>
        {/* Totals that leave a file out would be wrong, so a commit with one not counted says so instead. */}
        {files.some((f) => f.add === undefined || f.del === undefined) ? (
          ". Not every file's lines could be counted."
        ) : (
          <>
            {" with "}
            <strong className="text-foreground">{plural(files.reduce((n, f) => n + (f.add ?? 0), 0), "addition")}</strong>
            {" and "}
            <strong className="text-foreground">{plural(files.reduce((n, f) => n + (f.del ?? 0), 0), "deletion")}</strong>.
          </>
        )}
      </p>
      <Rows key={oid} of={files} name={(f) => f.path} more={(button) => <div>{button}</div>} row={(f) => <FileBox f={f} oid={oid} startOpen={open.has(f.path)} />} />
    </section>
  );
}
