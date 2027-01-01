// Forge on Alto: each file is one git repository. On the server (a
// file in the Alto cloud), the file's LiveWorker holds it and is its git
// server (backend/); this page reads and writes it there (server.ts). A file
// made signed out keeps its repository on this device (git.ts over
// IndexedDB) until it is opened signed in, when it moves to the server in place.
//
// The pages are a code host's: Code is the repository's home (its files, each
// with the commit that last changed it, the README under them, and About on
// the side), its folders and files; Commits lists history by day and shows a
// commit's diff; Branches makes, switches and deletes branches; Insights
// shows commits over time, the people and the languages; Clone gives the git
// address and tokens; Repositories lists your repositories and the ones you opened lately (alto.files.list(),
// recent()).
// Edits, new files, uploads and deletes collect as changes until Commit
// writes them as one commit.
// Drawn with alto-ui, as nomOS and the Board are. A page is made from what it
// reads, then shown whole (render()); its slower parts (the last commit on each
// file, counts) fill in as they come.
import "../shared/buffer";
import "./styles.css";
import { alto } from "@alto-os/sdk";
import { Button, cn } from "alto-ui";
import { LoaderCircle, RotateCcw } from "lucide-react";
import { useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { channel, deleteRepo, getMeta, loadFiles } from "./store";
import { Boundary } from "alto-ui/boundary";
import { showMarks } from "alto-ui/hidden-marks";
import { onNoRoom } from "alto-ui/kept";
import { shortcutKey } from "alto-ui/keys";
import { named } from "alto-ui/named";
import { onPageBack } from "alto-ui/on-page-away";
import { movedUnder, saveStaged, slot, togetherSoon } from "./changes";
import { CommitBar } from "./commit-bar";
import { head } from "./committed";
import { Header, Notice, Someones } from "./header";
import { UploadAsk } from "./import-export";
import { forgetEdits, onlyHere } from "./kept-edits";
import { go, inCode, leftFor, openPath, setScroller, showAgain, switchBranch, unborn } from "./navigation";
import { Broken, render } from "./render";
import { nameFile } from "./repo-name";
import { id, local, openRepository, repo, server } from "./repository";
import { fail, say } from "./say";
import { branch, creating, editing, isFile, meta, path, setCreating, setMeta, shown, started, subscribe, view } from "./state";
import { LINK, NOTE } from "./ui";

function Forge() {
  const v = useSyncExternalStore(subscribe, () => shown);
  const full = useSyncExternalStore(onNoRoom, () => JSON.stringify(onlyHere()));
  return (
    <div className="flex h-dvh flex-col text-body">
      <Boundary of={v}>
        <Header v={v} />
      </Boundary>
      {v.started && local && <Notice />}
      {v.someones && <Someones said={v.someones} />}
      <main ref={(e) => void setScroller(e)} className="min-h-0 flex-1 overflow-y-auto">
        {/* Each place is a page of its own: nothing typed on one stays on the next. */}
        {v.page.node ? (
          <div key={v.page.place} className="contents">
            <Boundary of={v.page.node} instead={<Broken />}>
              {v.page.node}
            </Boundary>
          </div>
        ) : (
          <Opening failed={v.openFailed} />
        )}
      </main>
      {/* Under the page, so what they type in doesn't move. */}
      <div role="status" className="shrink-0 bg-sidebar">
        {full && <NoRoom {...(JSON.parse(full) as NonNullable<ReturnType<typeof onlyHere>>)} />}
      </div>
      {v.bar && (
        <Boundary key={v.bar.n} of={v.bar}>
          <CommitBar items={v.bar.items} />
        </Boundary>
      )}
      {v.asking && <UploadAsk paths={v.asking.paths} answer={v.asking.answer} />}
    </div>
  );
}

/** What is typed in this file is only in this page: Done keeps it, in its editor, which its name opens from anywhere else. */
function NoRoom({ on, path: p, dir }: NonNullable<ReturnType<typeof onlyHere>>) {
  if (p === undefined) return null;
  const here = view === "code" && branch === on && (dir === undefined ? isFile && editing && path === p : creating === dir);
  const open = async () => {
    if (branch !== on) await switchBranch(on);
    if (dir === undefined) openPath(p, true);
    else await go(() => (inCode(dir), setCreating(dir)));
  };
  return (
    <p className="border-t px-gutter py-2.5 text-center">
      This browser has no room left: your last edits{" "}
      {!here && (
        <>
          in{" "}
          <button type="button" className={cn(LINK, "font-medium underline")} onClick={() => void open().catch(fail)}>
            {showMarks(`${p ? (dir ? `${dir}/${p}` : p) : "a new file"}${branch === on ? "" : ` on ${on}`}`)}
          </button>{" "}
        </>
      )}
      stay only while this page is open. {here ? "Press" : "Open it and press"} Done to keep them with your changes.
    </p>
  );
}

// --- Start

/** Before the first page: a line while the repository opens, or why it didn't and Try again. */
function Opening({ failed }: { failed?: string }) {
  if (failed === undefined) {
    return (
      <p className="flex items-center justify-center gap-2 py-10 text-muted-foreground">
        <LoaderCircle aria-hidden className="size-4 animate-spin" />
        Opening the repository…
      </p>
    );
  }
  return (
    <div role="alert" className="flex flex-col items-center gap-2 px-gutter py-10 text-center">
      <p>The repository didn't open.</p>
      <p className={cn(NOTE, "break-words")}>{failed}</p>
      <Button className="mt-1" variant="outline" size="sm" onClick={openRepository}>
        <RotateCcw />
        Try again
      </Button>
    </div>
  );
}

alto.onLiveFileRemoved(async (ids) => {
  for (const gone of ids) {
    await deleteRepo(gone);
    forgetEdits(gone);
  }
});

// Another tab of this origin saved: this repository (reload it), or named one (the list).
channel.addEventListener("message", async (e: MessageEvent<{ type: string; id: string; at?: string }>) => {
  if (!repo) return;
  if (e.data?.id === id && e.data.type === "saved" && local) {
    local.fs.load(await loadFiles(id));
    local.reset();
    await showAgain();
    await render(true);
  } else if (e.data?.type === "draft" && started && e.data.at === slot()) {
    // Another window kept or committed this person's changes: they come here, beside what this one hasn't kept yet.
    if (await saveStaged()) await render(true);
  } else if (e.data?.id === id && e.data.type === "meta") {
    setMeta((await getMeta(id)) ?? meta);
    void nameFile();
  } else if (view === "repos" && e.data?.type === "meta") await render(true);
});

// Back to a repository on the server: git pushes and other people may have moved it.
onPageBack(() => {
  if (view === "repos") return void render(true);
  if (!server) return;
  server.reset();
  togetherSoon();
  void (async () => {
    const gone = await showAgain();
    const on = branch;
    // Still there: an editor is open on it, and a page made again would have no file for it.
    if (gone === on) return say(`${gone === unborn ? "The repository has other branches now." : `${gone} was deleted.`} Press Done to keep what you typed.`, 0);
    const moved = await movedUnder(head);
    if (gone) say(leftFor(gone), 0);
    else if (moved.size) say(`${named([...moved.keys()])} changed on ${on} since your edit.`, 0);
    await render(true);
  })().catch(() => {});
});

// ⌘S held on in an editor: the first press closed it, and the browser would save the page with the next.
addEventListener("keydown", (e: KeyboardEvent) => e.repeat && (e.metaKey || e.ctrlKey) && shortcutKey(e) === "s" && e.preventDefault());

createRoot(document.getElementById("root")!).render(<Forge />);
openRepository();
