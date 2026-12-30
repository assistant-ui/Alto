import { Button, cn } from "alto-ui";
import { History } from "lucide-react";
import { useEffect, useState } from "react";
import { madeBy, madeThere, type Activity, type Commit } from "../shared/history";
import { showMarks } from "alto-ui/hidden-marks";
import { Avatar, When, whoOf } from "./ui";
import { head } from "./committed";
import { openCommit, openHistory } from "./navigation";
import { repo } from "./repository";
import { branch } from "./state";
import { Dot, Grow, LINK, META, SHA, summary } from "./ui";

/** The newest commit on the branch, or the newest that changed `target`: who, what and when, and a way to the history. */
export function LatestLine({ target, file = false }: { target: string; file?: boolean }) {
  const at = head;
  const [last, setLast] = useState<Commit>();
  const [count, setCount] = useState<Activity>();
  useEffect(() => {
    if (!at) return;
    if (!target) void repo.activity(at).then(setCount, () => {});
    void repo.log(branch, 1, target || undefined).then(([c]) => setLast(c), () => {});
  }, [at, target]);
  if (!at) return <span className="text-muted-foreground">No commits yet</span>;
  const history = (
    <Button variant="ghost" size="sm" className="ml-auto" title={target ? `Commits that changed ${showMarks(target)}` : "Every commit on this branch"} onClick={() => openHistory(target, file)}>
      <History />
      {target ? (
        "History"
      ) : count ? (
        <span>
          <strong>{`${count.commits.toLocaleString("en")}${count.more ? "+" : ""}`}</strong>
          {count.commits === 1 ? " Commit" : " Commits"}
        </span>
      ) : (
        "Commits"
      )}
    </Button>
  );
  if (!last) return history;
  const a = madeBy(last);
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <Avatar name={a.name} email={a.email} />
      <span className="shrink-0 font-medium">{whoOf(a)}</span>
      <button type="button" className={cn(LINK, "min-w-0 truncate text-muted-foreground hover:text-foreground")} title={showMarks(last.commit.message.trim())} onClick={() => openCommit(last.oid)}>
        {summary(last)}
      </button>
      <Grow />
      <span className={cn(META, "shrink-0 max-sm:hidden")}>
        <button type="button" className={cn(LINK, SHA)} title="Open this commit" onClick={() => openCommit(last.oid)}>
          {last.oid.slice(0, 7)}
        </button>
        <Dot />
        <When ms={a.time} there={madeThere(last)} />
      </span>
      {history}
    </span>
  );
}
