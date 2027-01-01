import { CloudError } from "@alto-os/sdk";
import { Button, cn, ConfirmButton, confirm, Input } from "alto-ui";
import { errorText } from "alto-ui/error-text";
import { isRetryable } from "alto-ui/retry";
import { GitBranch } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { MovedError } from "../shared/git";
import { madeBy, madeThere, type Commit } from "../shared/history";
import { showMarks } from "alto-ui/hidden-marks";
import { Avatar, When, whoOf } from "./ui";
import { going, head, showAt } from "./committed";
import { go, goTo, inCode } from "./navigation";
import { render } from "./render";
import { local, repo, server } from "./repository";
import { fail, say, waitFor } from "./say";
import { branch, canWrite } from "./state";
import { BADGE, Box, Dot, Empty, Grow, ITEM, LIST, META, PAGE, PAGE_TITLE, Rows, summary, TOOLBAR } from "./ui";

// --- Branches

/** No answer came, so the server may have done it or not: what it refuses comes as one of these two. */
const lost = (e: unknown) => !!server && !(e instanceof MovedError || (e instanceof CloudError && !isRetryable(e)));
/** After a failure: the branches as they are now. Offline, the page stays as it was. */
const listAgain = () => repo.branches().then(() => render(true), () => {});

/** Read the branch tip as its row comes near, as a repository may have thousands of branches. */
function Last({ tip }: { tip: string | undefined }) {
  const line = useRef<HTMLSpanElement>(null);
  const [top, setTop] = useState<Commit | "failed">();
  const read = useCallback(() => {
    if (!tip) return;
    setTop(undefined);
    void repo.readCommit(tip).then(setTop, () => setTop("failed"));
  }, [tip]);
  useEffect(() => {
    if (!tip) return;
    const near = new IntersectionObserver(
      (told) => {
        if (!told.some((at) => at.isIntersecting)) return;
        near.disconnect();
        read();
      },
      { rootMargin: "400px" },
    );
    near.observe(line.current!);
    return () => near.disconnect();
  }, [tip, read]);
  if (top === "failed") {
    return (
      <span className={META}>
        Couldn’t read the last commit.
        <Button variant="ghost" size="sm" onClick={read}>
          Try again
        </Button>
      </span>
    );
  }
  const a = top && madeBy(top);
  return (
    <span ref={line} className={cn(META, "min-h-5")}>
      {top && a ? (
        <>
          <Avatar name={a.name} email={a.email} size={16} />
          Updated <When ms={a.time} there={madeThere(top)} /> {`by ${whoOf(a)}`}
          <Dot />
          <span className="min-w-0 truncate">{summary(top)}</span>
        </>
      ) : (
        !tip && "No commits"
      )}
    </span>
  );
}

export async function branchesView(): Promise<ReactNode> {
  const def = await repo.defaultBranch();
  const names = await repo.branches();
  const tips = new Map(await Promise.all(names.map(async (b) => [b, await repo.head(b)] as const)));
  const row = (b: string) => {
    const at = tips.get(b);
    return (
      <li className={ITEM}>
        <span className="grid min-w-0 flex-1 gap-1">
          <span className="flex items-center gap-2">
            <button
              type="button"
              title={showMarks(`Show ${b}`)}
              className="max-w-full truncate rounded-md bg-brand/10 px-1.5 py-0.5 font-mono text-meta text-brand outline-none hover:bg-brand/15 focus-visible:ring-2 focus-visible:ring-ring/50"
              onClick={async () => {
                await goTo(b);
                await go(inCode);
              }}
            >
              {showMarks(b)}
            </button>
            {b === branch && <span className={BADGE}>showing</span>}
          </span>
          <Last key={at} tip={at} />
        </span>
        {canWrite && b !== def && (
          <span className="flex items-center gap-0.5">
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                try {
                  await repo.setDefaultBranch(b);
                } catch (e) {
                  return fail(e);
                }
                say(`${b} is the default branch: clones check it out.`);
                await render();
              }}
            >
              Make default
            </Button>
            <ConfirmButton
              ask="Delete?"
              onConfirm={() => {
                const answered = waitFor(`delete ${b}`, `Deleting ${b}…`);
                if (!answered) return;
                void (async () => {
                  const here = () => branch === b || going === b;
                  // Read first: with `b` gone, the page has to be at another.
                  const tip = here() ? await repo.head(def) : undefined;
                  let done = `Deleted ${b}.`;
                  const unlessGone = async (e: unknown) => {
                    if (!lost(e) || (await server!.headNow(b).catch(() => "unread"))) throw e;
                    done = `No answer came. ${b} isn't there now.`;
                  };
                  try {
                    await (server ? server.deleteBranch(b).catch(unlessGone) : local!.deleteBranch(b, at));
                  } catch (e) {
                    // As git branch -d: commits no other branch or tag has would go with it, and nothing brings them back.
                    if (!(e instanceof CloudError && e.code === "unmerged")) throw e;
                    if (!(await confirm({ title: showMarks(`Delete ${b}?`), text: "Some of its commits may be on no other branch or tag. Those can't be brought back.", action: "Delete" }))) return say("");
                    await server!.deleteBranch(b, at).catch(unlessGone);
                  }
                  if (here()) {
                    showAt(def, tip, b);
                    if (going === def) await goTo(def);
                  }
                  say(done);
                  await render();
                })()
                  .catch((e) => {
                    if (e instanceof MovedError) say(`Not deleted: somebody changed ${b} meanwhile.`);
                    else fail(e);
                    return listAgain();
                  })
                  .finally(answered);
              }}
            >
              Delete
            </ConfirmButton>
          </span>
        )}
      </li>
    );
  };
  const group = (title: string, list: string[]) =>
    list.length ? (
      <Box head={<strong className="font-medium">{title}</strong>}>
        <ul aria-label={title} className={LIST}>
          <Rows of={list} name={(b) => b} row={row} more={(button) => <li className="px-2 py-1.5">{button}</li>} />
        </ul>
      </Box>
    ) : null;
  const others = names.filter((b) => b !== def);
  /** The branch the button names: the page may be at another before this is drawn again. */
  const on = branch;
  return (
    <section aria-label="Branches" className={PAGE}>
      <div className={TOOLBAR}>
        <h2 className={PAGE_TITLE}>Branches</h2>
        <Grow />
        {canWrite && (
          <form
            className="flex gap-1.5"
            onSubmit={async (e) => {
              e.preventDefault();
              const name = (e.currentTarget.elements.namedItem("name") as HTMLInputElement).value.trim();
              if (!name || !head) return;
              if (branch !== on) return say(`Not made: you went to ${branch} meanwhile.`);
              const answered = waitFor("branch", `Making ${name}…`);
              if (!answered) return;
              try {
                await repo.createBranch(name, head);
                say(`Made ${name} from ${on}.`);
                // A branch gone to meanwhile stays.
                if (going === on) await goTo(name);
                await render();
              } catch (e) {
                const there = lost(e) && (await server!.headNow(name).catch(() => undefined));
                // The store's reason, in its own words (this page's, or the server's answer).
                say(there ? `No answer came. ${name} is there now.` : errorText(e));
                await listAgain();
              } finally {
                answered();
              }
            }}
          >
            <Input name="name" placeholder="new-branch" aria-label="New branch name" spellCheck={false} className="h-control w-44 font-mono text-meta" />
            <Button type="submit" size="sm" disabled={!head}>
              <GitBranch />
              {showMarks(`New branch from ${on}`)}
            </Button>
          </form>
        )}
      </div>
      {names.length ? (
        group("Default", names.includes(def) ? [def] : [])
      ) : (
        <Empty>
          <p>Branches start with the first commit.</p>
        </Empty>
      )}
      {group("Other branches", others)}
    </section>
  );
}
