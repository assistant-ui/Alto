import { Button, cn, Input } from "alto-ui";
import { ChevronRight } from "lucide-react";
import { useRef } from "react";
import { commitFirst, composing } from "alto-ui/keys";
import { OBJECT_MAX } from "../shared/git";
import { tooBig } from "./there";
import { Boundary } from "alto-ui/boundary";
import { showMarks } from "alto-ui/hidden-marks";
import { named } from "alto-ui/named";
import { Avatar } from "./ui";
import { askDiscard, changes, commit, committing, draftSoon, message, oneLine, readAuthor, setComposingIn, setMessage, there, undo } from "./changes";
import { openWeb } from "./clone-view";
import { baseName, statusOf } from "./committed";
import { download } from "./import-export";
import { openPath } from "./navigation";
import { server } from "./repository";
import { bar, branch, canWrite, editingAuthor, redraw, setBar, setEditingAuthor, type Status } from "./state";
import { LINK, Mark, META, NOTE } from "./ui";

// --- The commit bar

export async function readBar() {
  if (!changes.size) return void setBar(undefined);
  const paths = [...changes.keys()].sort().slice(0, 50);
  // Whatever can't be read, the bar is there: to commit them, or to drop them.
  const items = await Promise.all(paths.map(async (p) => ({ path: p, status: (await statusOf(p).catch(() => "modified" as const))! })));
  // A new n remounts the bar, dropping the caret, a typed name and the open list: only for a message its box doesn't show. A viewer's has no box.
  const box = document.querySelector<HTMLInputElement>("[data-commit-message]");
  setBar({ n: (bar?.n ?? 0) + (box && box.value !== oneLine(message) ? 1 : 0), items });
}

/** What the bar says of where they are. Nothing while they are on the server too. */
function whereNow(): string | undefined {
  if (there in WHERE) return WHERE[there as keyof typeof WHERE];
  const big = server && canWrite ? [...changes].filter(([, data]) => tooBig(data)).map(([p]) => p) : [];
  return big.length ? `Saved only in this browser: ${named(big)} (over ${OBJECT_MAX / 1024 / 1024} MB)` : undefined;
}
const WHERE = {
  slow: "Saving…",
  offline: "Saved only in this browser. Forge keeps trying.",
  full: "Saved only in this browser: commit or discard something.",
};

export function CommitBar({ items }: { items: { path: string; status: Status }[] }) {
  const name = useRef<HTMLInputElement>(null);
  const email = useRef<HTMLInputElement>(null);
  const author = readAuthor();
  const asking = !author || editingAuthor;
  /** The branch the button names: the page may be at another before this is drawn again. */
  const on = branch;
  const run = () => void commit(on, asking ? { name: name.current!, email: email.current! } : undefined);
  const enter = (e: React.KeyboardEvent) => {
    // Enter while an input method composes is its own.
    if (e.key === "Enter" && !composing(e) && !commitFirst(e)) {
      e.preventDefault();
      run();
    }
  };
  const more = changes.size - items.length;
  const where = whereNow();
  return (
    <section aria-label="Changes" className="shrink-0 border-t bg-background pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_-8px_oklch(0_0_0/0.12)]">
      <div className="mx-auto grid max-w-7xl gap-2 px-gutter py-2.5">
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 text-meta font-medium text-muted-foreground [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" />
            {`${changes.size} ${changes.size === 1 ? "change" : "changes"} not committed`}
            {where && <span role="status" className="font-normal">{`· ${where}`}</span>}
          </summary>
          <Boundary of={items}>
            <ul className="mt-1.5 max-h-48 overflow-y-auto">
              {items.map((c) => (
                <li key={c.path} className="flex min-h-item items-center gap-2">
                  <Mark st={c.status} />
                  <button type="button" className={cn(LINK, "min-w-0 flex-1 truncate font-mono text-meta")} onClick={() => openPath(c.path, true)}>
                    {showMarks(c.path)}
                  </button>
                  {canWrite ? (
                    <Button variant="ghost" size="xs" title="Undo this change" className="text-muted-foreground" onClick={() => void undo(c.path)}>
                      Undo
                    </Button>
                  ) : (
                    changes.get(c.path) && (
                      <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => download(baseName(c.path), changes.get(c.path)!)}>
                        Download
                      </Button>
                    )
                  )}
                </li>
              ))}
            </ul>
          </Boundary>
          {more > 0 && <p className={NOTE}>{`and ${more} more`}</p>}
        </details>
        {canWrite ? (
          <div className={cn("flex flex-wrap gap-2", asking ? "items-start" : "items-center")}>
            <Input
              data-commit-message
              defaultValue={oneLine(message)}
              placeholder="Commit message"
              aria-label="Commit message"
              className="h-control-lg min-w-48 flex-1"
              onChange={(e) => {
                setMessage(e.target.value, e.target);
                draftSoon(300);
              }}
              onCompositionStart={(e) => setComposingIn(e.currentTarget)}
              onCompositionEnd={() => {
                setComposingIn(undefined);
                draftSoon(300);
              }}
              onKeyDown={enter}
            />
            {asking ? (
              <div className="grid gap-1">
                <span className="flex flex-wrap gap-2">
                  <Input ref={name} placeholder="Your name" aria-label="Author name" defaultValue={author?.name ?? ""} autoComplete="name" className="h-control-lg w-40" onKeyDown={enter} />
                  <Input ref={email} type="email" placeholder="Email" aria-label="Author email" defaultValue={author?.email ?? ""} autoComplete="email" aria-describedby="email-seen" className="h-control-lg w-48" onKeyDown={enter} />
                </span>
                <span id="email-seen" className={NOTE}>
                  {openWeb ? "This repository is open to the web, so anyone can see it." : "Everyone who can open this repository sees it."}
                </span>
              </div>
            ) : (
              <span className={META}>
                <Avatar name={author.name} email={author.email} />
                {`as ${author.name}`}
                <Button variant="link" size="xs" className="px-1" onClick={() => (setEditingAuthor(true), void readBar().then(redraw))}>
                  Change
                </Button>
              </span>
            )}
            <span className="flex gap-2 max-sm:w-full">
              <Button
                variant="outline"
                size="lg"
                title="Drop every change"
                className="max-sm:flex-1"
                onClick={() =>
                  askDiscard()
                }
              >
                Discard
              </Button>
              <Button size="lg" className="max-sm:flex-1" disabled={committing} onClick={run}>{showMarks(`Commit to ${on}`)}</Button>
            </span>
          </div>
        ) : (
          // They were an editor: what they had is theirs still, to take along or drop.
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className={NOTE}>You can only view this repository now, so you can't commit these. Download what you want to keep.</p>
            <Button variant="outline" size="lg" title="Drop every change" onClick={askDiscard}>
              Discard
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
