import { alto } from "@alto-os/sdk";
import { Button } from "alto-ui";
import { errorText } from "alto-ui/error-text";
import { type ReactNode } from "react";
import { showMarks } from "alto-ui/hidden-marks";
import { branchesView } from "./branches-view";
import { changes } from "./changes";
import { cloneView } from "./clone-view";
import { readBar } from "./commit-bar";
import { head } from "./committed";
import { Start } from "./empty-repo";
import { fileView } from "./file-view";
import { folderView } from "./folder-view";
import { historyView } from "./history-view";
import { insightsView } from "./insights-view";
import { historyIsFile, historyPath } from "./navigation";
import { NewFile } from "./new-file";
import { reposView } from "./repos-view";
import { repo } from "./repository";
import { say } from "./say";
import { branch, creating, editing, isFile, meta, path, redraw, setBar, setBranchNames, setDefaultBranch, setDescription, setPage, shownCommit, started, view } from "./state";
import { Empty, NOTE, PAGE, PAGE_TITLE } from "./ui";

async function codeView(): Promise<ReactNode> {
  if (!head && !changes.size && creating === undefined) return <Start />;
  if (creating !== undefined) return <NewFile dir={creating} />;
  return isFile ? fileView(path) : folderView(path);
}

// --- Rendering

let renderSeq = 0;
/** Makes the page for where it is, then shows it, unless a newer render started meanwhile. */
export async function render() {
  // Until it opens, there's no page to make: a Code tab clicked meanwhile would offer to start a repository with history.
  if (!started) return;
  const mine = ++renderSeq;
  if (meta.movedTo) {
    setBar(undefined);
    setPage({ place: "moved", node: <Moved /> });
    return redraw();
  }
  // Offline, the header stays as it was: what was read before still opens.
  await Promise.all([readHeader().catch(() => {}), readBar()]);
  let node: ReactNode;
  try {
    node = await (view === "code"
      ? codeView()
      : view === "history"
        ? historyView()
        : view === "branches"
          ? branchesView()
          : view === "insights"
            ? insightsView()
            : view === "clone"
              ? cloneView()
              : reposView());
  } catch (e) {
    node = <Broken why={errorText(e)} />;
  }
  if (mine === renderSeq) {
    setPage({ place: JSON.stringify([view, branch, path, isFile, creating, editing, shownCommit, historyPath, historyIsFile]), node });
    redraw();
  }
}

async function readHeader() {
  const names = await repo.branches();
  setDefaultBranch(await repo.defaultBranch());
  if (!names.includes(branch)) names.push(branch);
  setBranchNames(names.sort());
  setDescription(await repo.description());
}

const Moved = () => (
  <section className="mx-auto grid w-full max-w-2xl content-start gap-4 px-gutter pt-12 pb-10">
    <h2 className={PAGE_TITLE}>{showMarks(`${meta.name} moved to the server`)}</h2>
    <p className="text-muted-foreground">Its history and branches are in a repository on the server now. Nothing of it is left in this file: delete it in Files.</p>
    <div>
      <Button onClick={() => void alto.openLiveFile(meta.movedTo!).catch(() => say("Open it from Home."))}>Open it</Button>
    </div>
  </section>
);

/** In place of a page that couldn't be drawn. The header, and the changes not committed yet, are outside it. */
export const Broken = ({ why }: { why?: string }) => (
  <div className={PAGE}>
    <Empty>
      <p>This page couldn't be shown.</p>
      {why && <p className={NOTE}>{showMarks(why)}</p>}
    </Empty>
  </div>
);
