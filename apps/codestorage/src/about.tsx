import { Button, cn, Textarea } from "alto-ui";
import { BookOpen, Cloud, GitBranch, History, Laptop, Pencil, Users } from "lucide-react";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { commitFirst, composing, escapes } from "alto-ui/keys";
import { type Activity, type LanguageBytes } from "../shared/history";
import { ContributorsList, LanguageBar } from "./insights";
import { Boundary } from "alto-ui/boundary";
import { showMarks } from "alto-ui/hidden-marks";
import { plural } from "./ui";
import { cloneUrl } from "./clone-view";
import { head } from "./committed";
import { openHistory, openView } from "./navigation";
import { render } from "./render";
import { repo, server } from "./repository";
import { fail } from "./say";
import { branchNames, canWrite, description, editingDescription, redraw, setDescription, setEditingDescription, subscribe } from "./state";
import { BADGE, IconButton, NOTE } from "./ui";

// --- Code: About, beside the root

export function About({ readmePath }: { readmePath?: string }) {
  const at = head;
  const desc = useSyncExternalStore(subscribe, () => description);
  const editingDesc = useSyncExternalStore(subscribe, () => editingDescription);
  const [activity, setActivity] = useState<Activity | null>();
  const [langs, setLangs] = useState<LanguageBytes[] | null>();
  useEffect(() => {
    if (!at) return;
    void repo.activity(at).then(setActivity, () => setActivity(null));
    void repo.languages(at).then(setLangs, () => setLangs(null));
  }, [at]);
  const edit = (on: boolean) => (setEditingDescription(on), redraw());
  const save = async (text: string) => {
    setEditingDescription(text);
    try {
      setDescription(await repo.setDescription(text));
      // A box written in, or opened again, while it was sent stays open.
      if (editingDescription === text) setEditingDescription(false);
      redraw();
      await render();
    } catch (e) {
      fail(e);
    }
  };
  const counting = (got: unknown, ready: ReactNode) => (!at ? <p className={NOTE}>Counted from the first commit.</p> : got === null ? <p className={NOTE}>Couldn't count them.</p> : got === undefined ? <p className={NOTE}>Counting…</p> : ready);
  const fact = "flex items-center gap-2 text-muted-foreground [&_svg]:size-4";
  const people = activity?.contributors ?? [];
  return (
    <aside aria-label="About" className="grid content-start gap-6 lg:border-l lg:border-foreground/[0.06] lg:pl-8">
      <section className="grid gap-3">
        <div className="flex items-center justify-between">
          <h2 className="text-title">About</h2>
          {canWrite && <IconButton icon={Pencil} label="Edit the description" onClick={() => editingDesc === false && edit(true)} />}
        </div>
        {editingDesc !== false ? (
          <form
            className="grid gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void save((e.currentTarget.elements.namedItem("description") as HTMLTextAreaElement).value);
            }}
          >
            <Textarea
              autoFocus
              name="description"
              aria-label="Description"
              maxLength={350}
              rows={3}
              placeholder="What this repository is"
              defaultValue={editingDesc === true ? desc : editingDesc}
              onChange={(e) => setEditingDescription(e.target.value)}
              onKeyDown={(e) => {
                if (composing(e)) return;
                if (e.key === "Enter" && !e.shiftKey && !commitFirst(e)) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                } else if (escapes(e)) edit(false);
              }}
            />
            <span className="flex justify-end gap-1.5">
              <Button type="button" variant="ghost" size="sm" onClick={() => edit(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm">
                Save
              </Button>
            </span>
          </form>
        ) : (
          <p className="text-message">{(desc && showMarks(desc)) || <span className="text-muted-foreground">{canWrite ? "No description yet." : "No description."}</span>}</p>
        )}
        <ul className="grid gap-1.5">
          {readmePath && (
            <li>
              <button type="button" className={cn(fact, "hover:text-foreground")} onClick={() => document.querySelector("[aria-label=README]")?.scrollIntoView({ block: "start" })}>
                <BookOpen />
                Readme
              </button>
            </li>
          )}
          <li>
            <button type="button" className={cn(fact, "hover:text-foreground")} onClick={() => openHistory()}>
              <History />
              {activity ? `${activity.commits.toLocaleString("en")}${activity.more ? "+" : ""} ${activity.commits === 1 ? "commit" : "commits"}` : "Commits"}
            </button>
          </li>
          <li>
            <button type="button" className={cn(fact, "hover:text-foreground")} onClick={() => openView("branches")}>
              <GitBranch />
              {plural(branchNames.length, "branch", "branches")}
            </button>
          </li>
          <li>
            <button type="button" className={cn(fact, "hover:text-foreground")} onClick={() => openView("insights")}>
              <Users />
              {activity ? plural(people.length, "contributor") : "Contributors"}
            </button>
          </li>
          <li className={fact}>
            {server ? <Cloud /> : <Laptop />}
            {server ? (cloneUrl() ? "On the server: git clones and pushes it" : "On the server") : "On this device only"}
          </li>
        </ul>
      </section>
      <section className="grid gap-3 border-t border-foreground/[0.06] pt-5">
        <h2 className="text-title">Languages</h2>
        <Boundary of={langs}>{counting(langs, langs && <LanguageBar langs={langs} />)}</Boundary>
      </section>
      <section className="grid gap-3 border-t border-foreground/[0.06] pt-5">
        <h2 className="flex items-center gap-2 text-title">
          Contributors
          {activity && <span className={BADGE}>{people.length}</span>}
        </h2>
        {counting(
          activity,
          activity && (
            <>
              <ContributorsList people={people} total={activity.commits} limit={8} />
              {people.length > 8 && (
                <Button variant="link" size="sm" className="justify-self-start px-0" onClick={() => openView("insights")}>
                  {`and ${people.length - 8} more`}
                </Button>
              )}
            </>
          ),
        )}
      </section>
    </aside>
  );
}
