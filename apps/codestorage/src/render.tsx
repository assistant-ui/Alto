import { alto } from "@alto-os/sdk";
import { Button } from "alto-ui";
import { errorText } from "alto-ui/error-text";
import { isRetryable } from "alto-ui/retry";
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
import { branch, creating, editing, isFile, meta, page, path, redraw, setBar, setBranchNames, setDefaultBranch, setDescription, setPage, shownCommit, started, view } from "./state";
import { Empty, NOTE, PAGE, PAGE_TITLE } from "./ui";

async function codeView(unasked: boolean): Promise<ReactNode> {
  if (!head && !changes.size && creating === undefined) return <Start />;
  if (creating !== undefined) return <NewFile dir={creating} />;
  return isFile ? fileView(path) : folderView(path, unasked);
}

// --- Rendering

let renderSeq = 0;
/** The person asked for a page that isn't shown yet. */
let owed = false;
const here = () => JSON.stringify([view, branch, path, isFile, creating, editing, shownCommit, historyPath, historyIsFile]);
/**
 * Makes the page for where it is, then shows it, unless a newer render started meanwhile. `unasked`: a read the person
 * didn't ask for; where it fails but may work later, the page they have of this place stays, with what they typed. Where it
 * came before a page they asked for was shown, that one is made again.
 */
export async function render(unasked = false) {
  // Until it opens, there's no page to make: a Code tab clicked meanwhile would offer to start a repository with history.
  if (!started) return;
  const mine = ++renderSeq;
  if (!unasked) owed = true;
  if (meta.movedTo) {
    setBar(undefined);
    owed = false;
    setPage({ place: "moved", node: <Moved /> });
    return redraw();
  }
  // Offline, the header stays as it was: what was read before still opens.
  await Promise.all([readHeader().catch(() => {}), readBar()]);
  let node: ReactNode;
  try {
    node = await (view === "code"
      ? codeView(unasked)
      : view === "history"
        ? historyView()
        : view === "branches"
          ? branchesView()
          : view === "insights"
            ? insightsView()
            : view === "clone"
              ? cloneView()
              : reposView(unasked));
  } catch (e) {
    if (unasked && owed && mine === renderSeq) return render();
    // The header and the bar, read above, are still drawn.
    if (unasked && isRetryable(e) && page.place === here()) return redraw();
    node = <Broken why={errorText(e)} again={isRetryable(e)} />;
  }
  if (mine === renderSeq) {
    owed = false;
    setPage({ place: here(), node });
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
export const Broken = ({ why, again }: { why?: string; again?: boolean }) => (
  <div className={PAGE}>
    <Empty>
      <p>This page couldn't be shown.</p>
      {why && <p className={NOTE}>{showMarks(why)}</p>}
      {again && (
        <Button variant="secondary" size="sm" onClick={() => void render()}>
          Try again
        </Button>
      )}
    </Empty>
  </div>
);
