import { Button, cn, Input } from "alto-ui";
import { BookMarked, ChartColumn, Cloud, Code, GitBranch, History, Laptop, Terminal, type LucideIcon } from "lucide-react";
import { NameField } from "alto-ui/name-field";
import { showMarks } from "alto-ui/hidden-marks";
import { answerWhose } from "./changes";
import { openView } from "./navigation";
import { rename } from "./repo-name";
import { server } from "./repository";
import { fail } from "./say";
import { setNaming, shown, type View } from "./state";
import { BADGE, LINK } from "./ui";

// --- The page

const TABS: { view: View; label: string; icon: LucideIcon }[] = [
  { view: "code", label: "Code", icon: Code },
  { view: "history", label: "Commits", icon: History },
  { view: "branches", label: "Branches", icon: GitBranch },
  { view: "insights", label: "Insights", icon: ChartColumn },
  { view: "clone", label: "Clone", icon: Terminal },
];

export function Header({ v }: { v: typeof shown }) {
  return (
    <header className="shrink-0 border-b bg-background pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 gap-y-1 px-gutter pt-3">
        <BookMarked aria-hidden className="size-5 shrink-0 text-muted-foreground" />
        <nav aria-label="Repository" className="flex min-w-0 items-center gap-1.5 text-title font-normal">
          <button type="button" className={cn(LINK, "text-muted-foreground hover:text-foreground")} onClick={() => openView("repos")}>
            Repositories
          </button>
          <span aria-hidden className="text-muted-foreground/60">
            /
          </span>
          <h1 className="min-w-0 text-title">
            {v.naming ? (
              <NameField as={Input} aria-label="Repository name" maxLength={80} name={v.name} className="h-control w-64 text-title" onClose={() => setNaming(false)} onName={(name) => void rename(name).catch(fail)} />
            ) : (
              <button type="button" title="Rename this repository" className={cn(LINK, "block max-w-full truncate")} onClick={() => setNaming(true)}>
                {showMarks(v.name)}
              </button>
            )}
          </h1>
        </nav>
        {v.started && (
          <span className="flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-meta text-muted-foreground [&_svg]:size-3.5">
            {server ? <Cloud /> : <Laptop />}
            {server ? "On the server" : "On this device"}
          </span>
        )}
        <span role="status" aria-live="polite" className="ml-auto min-w-0 text-meta break-words text-muted-foreground max-sm:basis-full">
          {v.status}
        </span>
      </div>
      <nav aria-label="Views" className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-gutter [scrollbar-width:none]">
        {TABS.map((t) => (
          <button
            key={t.view}
            type="button"
            aria-pressed={v.view === t.view}
            onClick={() => openView(t.view)}
            className="relative flex h-subbar shrink-0 items-center gap-1.5 px-2 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 aria-pressed:font-medium aria-pressed:text-foreground aria-pressed:after:absolute aria-pressed:after:inset-x-1 aria-pressed:after:-bottom-px aria-pressed:after:h-0.5 aria-pressed:after:rounded-full aria-pressed:after:bg-foreground [&_svg]:size-4"
          >
            <t.icon />
            {t.label}
            {t.view === "branches" && v.started && <span className={BADGE}>{v.branches}</span>}
          </button>
        ))}
      </nav>
    </header>
  );
}

/** Under the header: a repository on this device moves to the server when it's opened signed in. */
export const Notice = () => (
  <div role="note" className="shrink-0 border-b bg-sidebar">
    <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 gap-y-2 px-gutter py-2.5 text-muted-foreground">
      <Laptop className="size-4 shrink-0" />
      <span className="min-w-0 flex-1">This repository is only on this device. Sign in to Alto and open it again: it moves to the server, where your other devices open it and you can make it clonable.</span>
    </div>
  </div>
);

/** Changes are here from before Forge noted whose they are: nothing of them shows until the person says that they are theirs. */
export const Someones = ({ said }: { said: "ask" | "no" }) => (
  <div role="note" className="shrink-0 border-b bg-sidebar">
    <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 gap-y-2 px-gutter py-2.5">
      <span className="min-w-0 flex-1 basis-72">
        {said === "ask" ? "This browser has changes to this repository that weren't committed, and Forge doesn't know whose they are. Are they yours?" : "They won't show in your account. Nothing was deleted."}
      </span>
      <span className="flex gap-2">
        {said === "ask" ? (
          <>
            <Button variant="outline" size="sm" onClick={() => void answerWhose(true).catch(fail)}>
              They're mine
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void answerWhose(false).catch(fail)}>
              Not mine
            </Button>
          </>
        ) : (
          <Button variant="outline" size="sm" onClick={() => void answerWhose("undo").catch(fail)}>
            Undo
          </Button>
        )}
      </span>
    </div>
  </div>
);
