import { alto, CloudError, type AppFile } from "@alto-os/sdk";
import { Button, cn } from "alto-ui";
import { BookMarked, Plus } from "lucide-react";
import { type ReactNode } from "react";
import { showMarks } from "alto-ui/hidden-marks";
import { newFile } from "alto-ui/new-file";
import { isRetryable } from "alto-ui/retry";
import { When } from "./ui";
import { render } from "./render";
import { say } from "./say";
import { BADGE, BOX, Empty, Grow, ITEM, ITEM_CLICK, LINK, LIST, META, NARROW, NOTE, PAGE_TITLE, TOOLBAR } from "./ui";

// --- Repositories

/** What to say when Alto refused: its own words, or `outside` when the page isn't in Alto. */
const refused = (e: unknown, outside: string) => (e instanceof CloudError && e.code !== "no-shell" ? e.message : outside);

async function newRepo() {
  try {
    await newFile();
  } catch (e) {
    say(refused(e, "Open Forge from Alto to make new repositories."));
  }
}

/** One repository in the lists: its name and where it is; a click opens it in its own tab, through Alto. */
function RepoRow({ f, kind }: { f: AppFile; kind: "changed" | "opened" }) {
  const at = kind === "changed" ? f.updatedAt : f.openedAt;
  const open = async () => {
    try {
      await alto.files.open(f.address);
    } catch (e) {
      const gone = e instanceof CloudError && e.code === "no-file";
      say(gone ? `${f.name} isn't there any more, or isn't shared with you now.` : refused(e, "Open Forge from Alto to open it."), 4000);
      if (gone) await render();
    }
  };
  return (
    <li className={cn(ITEM, ITEM_CLICK)} onClick={() => void open()}>
      <span className="grid min-w-0 flex-1 gap-1">
        <span className="flex min-w-0 items-center gap-2">
          <BookMarked className="size-4 shrink-0 text-muted-foreground" />
          <button type="button" className={cn(LINK, "truncate font-medium")} onClick={(e) => (e.stopPropagation(), void open())}>
            {showMarks(f.name)}
          </button>
          {f.shared && <span className={BADGE}>Shared</span>}
        </span>
        <span className={META}>
          {[f.host, f.folder].filter(Boolean).join(" · ")}
          {at !== undefined && (
            <>
              {` · ${kind === "changed" ? "Changed" : "Opened"} `}
              <When ms={at} />
            </>
          )}
        </span>
      </span>
    </li>
  );
}

/** Your repositories (every one you own or that is shared with you) and the ones opened here lately. */
export async function reposView(unasked: boolean): Promise<ReactNode> {
  // Its own toolbar: a repository may be named "New repository" too, as every new one is at first.
  const top = (
    <div role="toolbar" aria-label="Repositories" className={TOOLBAR}>
      <h2 className={PAGE_TITLE}>Repositories</h2>
      <Grow />
      <Button size="sm" onClick={() => void newRepo()}>
        <Plus />
        New repository
      </Button>
    </div>
  );
  let all: AppFile[];
  let recent: AppFile[];
  try {
    [all, recent] = await Promise.all([alto.files.list(), alto.files.recent({ limit: 5 })]);
  } catch (e) {
    if (unasked && isRetryable(e)) throw e;
    const outside = e instanceof CloudError && e.code === "no-shell";
    return (
      <section className={NARROW}>
        {top}
        <Empty>
          <p>{refused(e, "Open Forge from Alto to see your repositories.")}</p>
          {!outside && (
            <Button size="sm" variant="secondary" onClick={() => void render()}>
              Try again
            </Button>
          )}
        </Empty>
      </section>
    );
  }
  const yours = [...all].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.name.localeCompare(b.name));
  const heading = "mt-2 text-title";
  return (
    <section className={NARROW}>
      {top}
      {recent.length > 0 && (
        <>
          <h3 className={heading}>Recent</h3>
          <ul aria-label="Recent" className={cn(BOX, LIST)}>
            {recent.map((f) => (
              <RepoRow key={f.address} f={f} kind="opened" />
            ))}
          </ul>
        </>
      )}
      <h3 className={heading}>Your repositories</h3>
      {yours.length ? (
        <ul aria-label="Your repositories" className={cn(BOX, LIST)}>
          {yours.map((f) => (
            <RepoRow key={f.address} f={f} kind="changed" />
          ))}
        </ul>
      ) : (
        <Empty>
          <p>No repositories yet.</p>
          <Button variant="link" onClick={() => void newRepo()}>
            New repository
          </Button>
        </Empty>
      )}
      <p className={NOTE}>Each repository is a file in Alto. Rename, move, share or delete one in Files.</p>
    </section>
  );
}
