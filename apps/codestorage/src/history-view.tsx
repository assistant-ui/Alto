import { Button, cn } from "alto-ui";
import { Copy, GitCommitHorizontal, X } from "lucide-react";
import { type ReactNode } from "react";
import { madeBy, madeThere, PATH_WALK_MAX, type Commit } from "../shared/history";
import { Boundary } from "alto-ui/boundary";
import { showMarks } from "alto-ui/hidden-marks";
import { Avatar, dayOf, When, whoOf } from "./ui";
import { BranchPicker } from "./branch-picker";
import { commitView } from "./commit-view";
import { Crumbs } from "./crumbs";
import { historyIsFile, historyPath, openCommit, openHistory } from "./navigation";
import { repo } from "./repository";
import { copy } from "./say";
import { branch, shownCommit } from "./state";
import { BADGE, BOX, Empty, IconButton, ITEM, ITEM_CLICK, LINK, LIST, META, NOTE, PAGE, PAGE_TITLE, SHA, summary, TOOLBAR } from "./ui";

function CommitRow({ c }: { c: Commit }) {
  const a = madeBy(c);
  const body = c.commit.message.trim().split("\n").slice(1).join("\n").trim();
  return (
    <li className={cn(ITEM, ITEM_CLICK)} onClick={(e) => !(e.target as Element).closest("button") && openCommit(c.oid)}>
      <span className="grid min-w-0 flex-1 gap-1">
        <span className="flex min-w-0 items-center gap-1.5">
          <button type="button" className={cn(LINK, "truncate font-medium")} title={showMarks(body) || summary(c)} onClick={() => openCommit(c.oid)}>
            {summary(c)}
          </button>
          {body && (
            <span title={showMarks(body)} className={cn(BADGE, "px-1.5")}>
              …
            </span>
          )}
        </span>
        <span className={META}>
          <Avatar name={a.name} email={a.email} size={16} />
          <strong className="font-medium text-foreground">{whoOf(a)}</strong> committed <When ms={a.time} there={madeThere(c)} />
        </span>
      </span>
      <span className="flex items-center gap-0.5">
        <Button variant="outline" size="sm" className={SHA} title="Open this commit" onClick={() => openCommit(c.oid)}>
          {c.oid.slice(0, 7)}
        </Button>
        <IconButton icon={Copy} label="Copy the full commit id" onClick={() => void copy(c.oid, "commit id")} />
      </span>
    </li>
  );
}

export async function historyView(): Promise<ReactNode> {
  if (shownCommit) return commitView(shownCommit);
  const log = await repo.log(branch, 300, historyPath);
  const walked = `Forge looked through ${PATH_WALK_MAX.toLocaleString("en")} commits on ${branch}`;
  const top = (
    <div className={TOOLBAR}>
      <BranchPicker />
      {historyPath ? (
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="text-muted-foreground">History for</span>
          <Crumbs p={historyPath} file={historyIsFile} />
          <IconButton icon={X} label="Show every commit" onClick={() => openHistory()} />
        </span>
      ) : (
        <h2 className={PAGE_TITLE}>Commits</h2>
      )}
    </div>
  );
  if (!log.length)
    return (
      <div className={PAGE}>
        {top}
        <Empty>
          <p>{showMarks(log.cut ? `${walked}, and none changed ${historyPath}. Older changes may be missing.` : historyPath ? `No commits on ${branch} changed ${historyPath}.` : `No commits on ${branch} yet.`)}</p>
        </Empty>
      </div>
    );
  const days: { day: string; commits: Commit[] }[] = [];
  for (const c of log) {
    const day = dayOf(madeThere(c));
    if (days.at(-1)?.day !== day) days.push({ day, commits: [] });
    days.at(-1)!.commits.push(c);
  }
  return (
    <section aria-label="Commits" className={PAGE}>
      {top}
      {days.map(({ day, commits }) => (
        <div key={commits[0]!.oid} className="grid gap-2">
          <h3 className="flex items-center gap-2 text-meta font-medium text-muted-foreground">
            <GitCommitHorizontal className="size-4" />
            {`Commits on ${day}`}
          </h3>
          <ol aria-label={`Commits on ${day}`} className={cn(BOX, LIST)}>
            {commits.map((c) => (
              <Boundary key={c.oid} of={c}>
                <CommitRow c={c} />
              </Boundary>
            ))}
          </ol>
        </div>
      ))}
      {log.length >= 300 && <p className={NOTE}>The newest 300 commits.</p>}
      {log.cut && <p className={NOTE}>{showMarks(`${walked} and stopped there. Older changes may be missing.`)}</p>}
    </section>
  );
}
