// The list: the open roles on top, each with how many are in the funnel, the stages with their counts, and the candidates by
// stage: columns where it is wide, one list on a phone.
import { ArrowUpRight, BriefcaseBusiness, Ellipsis, FileText, RefreshCw, X } from "lucide-react";
import { Button, cn, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "alto-ui";
import { showMarks } from "alto-ui/hidden-marks";
import { useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from "react";
import type { State } from "../backend/src/host";
import { candidateLabel, HIRING_STAGES, OPEN_STAGES, ROLE_BUCKETS, roleTitle, stageLabel, type HiringRole, type HiringStage, type Listed } from "../shared/hiring";
import { GithubGlance, type ReadGithub } from "./github";
import { agentOf, ago, day, Minute, NameMissing, SourceIcon, StageDot } from "./parts";
import { ProfileGlance } from "./profile";

export type Filter = { stage: "open" | HiringStage; role: string | null };

const countsOf = (list: readonly Listed[]) => {
  const counts: Partial<Record<HiringStage, number>> = {};
  for (const { stage } of list) counts[stage] = (counts[stage] ?? 0) + 1;
  return counts;
};

/** `top`: how far down it was, for when it comes back from a candidate. */
export function List({ state, filter, setFilter, top, ask, onOpen, onRoles }: { state: State; filter: Filter; setFilter: (next: (was: Filter) => Filter) => void; top: RefObject<number>; ask: ReadGithub; onOpen: (key: string) => void; onRoles: () => void }) {
  const { rolesSync } = state;
  const listRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (listRef.current) listRef.current.scrollTop = top.current;
  }, [top]);
  const roles = state.roles.filter((r) => r.open);
  const all = useMemo(() => [...state.candidates].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)), [state.candidates]);
  const inRole = filter.role ? all.filter((c) => c.role === filter.role) : all;
  const stages = filter.stage === "open" ? OPEN_STAGES : [filter.stage];
  const count = (s: HiringStage) => inRole.filter((c) => c.stage === s).length;
  const bucketsShown = ROLE_BUCKETS.filter((b) => all.some((c) => c.role === b.id));

  return (
    <div className="flex h-full min-h-0 flex-col" data-hiring-view>
      <header className="flex h-12 shrink-0 items-center gap-2 pr-3 pl-[calc(0.75rem+var(--mark-space,0px))]">
        <h1 className="text-15 font-semibold tracking-tight">Hiring</h1>
        <div className="ml-auto flex items-center gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" className="text-muted-foreground" aria-label="More" data-hiring-menu>
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuItem onSelect={onRoles}>
                <RefreshCw />
                Read the job pages again
              </DropdownMenuItem>
              {state.settings.links?.map(({ label, url }) => (
                <DropdownMenuItem key={url} asChild>
                  <a href={url} target="_blank" rel="noreferrer noopener">
                    <ArrowUpRight />
                    {label}
                  </a>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      <div ref={listRef} onScroll={(e) => (top.current = e.currentTarget.scrollTop)} className="@container min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-6xl flex-col gap-5 px-3 pt-1 pb-10 sm:px-4">
          <Funnel counts={count} stage={filter.stage} onStage={(s) => setFilter((f) => ({ ...f, stage: f.stage === s ? "open" : s }))} />

          <section aria-label="Open roles" data-hiring-roles>
            <div className="mb-2 flex items-baseline justify-between gap-3">
              <h2 className="text-xs font-medium text-muted-foreground">Open roles</h2>
              {rolesSync && (
                <span className={cn("truncate text-xs", rolesSync.error ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground")} title={rolesSync.error}>
                  {rolesSync.error ? "Couldn't read a job page" : <Minute>{(now) => `Synced ${ago(rolesSync.at, now)}`}</Minute>}
                </span>
              )}
            </div>
            {roles.length ? (
              <div className="grid grid-cols-1 gap-2 @2xl:grid-cols-3">
                {roles.map((r) => (
                  <RoleCard key={r.id} role={r} counts={countsOf(all.filter((c) => c.role === r.id))} active={filter.role === r.id} onPick={() => setFilter((f) => ({ ...f, role: f.role === r.id ? null : r.id }))} />
                ))}
              </div>
            ) : (
              <p className="rounded-lg border border-dashed px-3 py-3 text-sm text-muted-foreground">No roles yet. Read the job pages from the menu.</p>
            )}
            {(bucketsShown.length > 0 || filter.role) && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5" data-hiring-buckets>
                {bucketsShown.map((b) => (
                  <Chip key={b.id} pressed={filter.role === b.id} onClick={() => setFilter((f) => ({ ...f, role: f.role === b.id ? null : b.id }))}>
                    {b.title}
                    <span className="font-normal tabular-nums">{all.filter((c) => c.role === b.id && OPEN_STAGES.includes(c.stage)).length}</span>
                  </Chip>
                ))}
                {filter.role && (
                  <button type="button" onClick={() => setFilter((f) => ({ ...f, role: null }))} className="ml-1 flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground" data-hiring-clear-role>
                    <X className="size-3" />
                    All roles
                  </button>
                )}
              </div>
            )}
          </section>

          {all.length === 0 ? (
            <div className="flex flex-col items-center rounded-xl px-6 py-10 text-center">
              <span className="flex size-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                <BriefcaseBusiness className="size-5" />
              </span>
              <h2 className="mt-4 text-sm font-medium">No candidates yet</h2>
              <p className="mt-1 max-w-sm text-sm text-balance text-muted-foreground">Applications land here as {agentOf(state.settings)} adds them.</p>
            </div>
          ) : (
            <div className={cn("grid grid-cols-1 gap-4", filter.stage === "open" && "@4xl:grid-cols-4 @4xl:gap-3")} data-hiring-board>
              {stages.map((s) => (
                <StageColumn key={s} stage={s} list={inRole.filter((c) => c.stage === s)} roles={state.roles} ask={ask} onOpen={onOpen} single={filter.stage !== "open"} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Chip({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        "flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:h-8",
        pressed ? "border-transparent bg-foreground text-background" : "border-foreground/[0.09] text-muted-foreground hover:border-foreground/15 hover:bg-foreground/[0.04] hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function RoleCard({ role, counts, active, onPick }: { role: HiringRole; counts: Partial<Record<HiringStage, number>>; active: boolean; onPick: () => void }) {
  const inFunnel = OPEN_STAGES.reduce((a, s) => a + (counts[s] ?? 0), 0);
  const fresh = counts.new ?? 0;
  const meta = [role.location, role.type, role.comp].filter(Boolean).join(" · ");
  return (
    <div
      className={cn(
        "group relative flex min-w-0 flex-col rounded-xl border bg-card px-3 py-2.5 transition-colors",
        active ? "border-foreground/30 ring-1 ring-foreground/10" : "border-foreground/[0.08] hover:border-foreground/15",
      )}
      data-hiring-role={role.id}
      data-active={active || undefined}
    >
      <button type="button" onClick={onPick} aria-pressed={active} className="absolute inset-0 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring/50" aria-label={`Show ${role.title} candidates`} />
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="min-w-0 truncate text-sm font-medium">{role.title}</span>
        <a href={role.url} target="_blank" rel="noreferrer noopener" className="relative z-10 shrink-0 rounded text-muted-foreground hover:text-foreground pointer-coarse:after:absolute pointer-coarse:after:-inset-2.5 pointer-coarse:after:content-['']" aria-label={`${role.title} job page`} title={role.url}>
          <ArrowUpRight className="size-3.5" />
        </a>
        <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
          {inFunnel ? (
            <>
              {inFunnel} in funnel{fresh ? <span className="text-sky-600 dark:text-sky-400"> · {fresh} new</span> : null}
            </>
          ) : (
            "No one yet"
          )}
        </span>
      </div>
      {meta && <p className="mt-0.5 truncate text-xs text-muted-foreground">{meta}</p>}
      <p className="mt-1 line-clamp-2 hidden text-xs leading-relaxed text-muted-foreground/90 @xl:block">{role.summary}</p>
    </div>
  );
}

/** The stages and their counts: the open ones as a funnel, then the closed ones; one picked shows only it. */
function Funnel({ counts, stage, onStage }: { counts: (s: HiringStage) => number; stage: Filter["stage"]; onStage: (s: HiringStage) => void }) {
  return (
    <div role="toolbar" aria-label="Stages" className="grid grid-cols-3 gap-1 rounded-xl bg-foreground/[0.04] p-1 @2xl:grid-cols-6" data-hiring-funnel>
      {HIRING_STAGES.map((s) => (
        <button
          key={s.id}
          type="button"
          aria-pressed={stage === s.id}
          onClick={() => onStage(s.id)}
          data-hiring-stage={s.id}
          className={cn(
            "flex min-w-0 flex-col items-start rounded-lg px-2.5 py-1.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
            stage === s.id ? "bg-background shadow-xs dark:bg-foreground/[0.1]" : "hover:bg-background/60 dark:hover:bg-foreground/[0.05]",
          )}
        >
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <StageDot stage={s.id} />
            {s.label}
          </span>
          {/* A closed stage's count recedes; its label stays readable (the whole button at 70% fell to 2.6:1). */}
          <span className={cn("text-lg leading-tight font-semibold tabular-nums", !s.open && stage !== s.id && "text-muted-foreground")}>{counts(s.id)}</span>
        </button>
      ))}
    </div>
  );
}

function StageColumn({ stage, list, roles, ask, onOpen, single }: { stage: HiringStage; list: Listed[]; roles: readonly HiringRole[]; ask: ReadGithub; onOpen: (key: string) => void; single: boolean }) {
  return (
    <section className="flex min-w-0 flex-col" data-hiring-column={stage}>
      <h2 className="mb-1.5 flex items-center gap-1.5 px-0.5 text-xs font-medium text-muted-foreground">
        <StageDot stage={stage} />
        {stageLabel(stage)}
        <span className="tabular-nums">{list.length}</span>
      </h2>
      {list.length ? (
        <ul className={cn("flex flex-col gap-1.5", single && "@2xl:grid @2xl:grid-cols-2")}>
          {list.map((c) => (
            <CandidateCard key={c.key} c={c} roles={roles} ask={ask} onOpen={() => onOpen(c.key)} />
          ))}
        </ul>
      ) : (
        <p className="rounded-lg border border-dashed border-foreground/[0.08] px-3 py-3 text-xs text-muted-foreground">No one here.</p>
      )}
    </section>
  );
}

function CandidateCard({ c, roles, ask, onOpen }: { c: Listed; roles: readonly HiringRole[]; ask: ReadGithub; onOpen: () => void }) {
  const waiting = c.rejection?.requestedAt && !c.rejection.outbox ? "Rejection requested" : c.screenRequestedAt && !c.summary ? "Screening requested" : null;
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full min-w-0 flex-col rounded-xl border border-foreground/[0.08] bg-card px-3 py-2.5 text-left transition-colors outline-none hover:border-foreground/15 hover:bg-foreground/[0.02] focus-visible:ring-2 focus-visible:ring-ring/50"
        data-hiring-candidate={c.key}
      >
        <span className="flex w-full min-w-0 items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{candidateLabel(c)}</span>
          <time className="shrink-0 text-xs text-muted-foreground tabular-nums" dateTime={c.receivedAt}>
            {day(c.receivedAt)}
          </time>
        </span>
        <NameMissing c={c} />
        <span className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{showMarks(c.aim)}</span>
        <ProfileGlance c={c} />
        <span className="mt-1.5 flex min-w-0 items-center gap-1.5 text-11 text-muted-foreground">
          <SourceIcon c={c} />
          <span className="min-w-0 truncate">{roleTitle(c.role, roles)}</span>
          {c.files.length > 0 && (
            <span className="flex shrink-0 items-center gap-0.5" title={c.files.map((f) => showMarks(f.name)).join(", ")}>
              · <FileText className="size-3" aria-label="Resume" />
            </span>
          )}
        </span>
        <GithubGlance c={c} ask={ask} />
        {c.summary ? (
          <span className="mt-1.5 line-clamp-2 border-t border-foreground/[0.06] pt-1.5 text-xs text-foreground/80">{c.summary.text}</span>
        ) : (
          <span className="mt-1.5 text-11 font-medium text-amber-700 dark:text-amber-400">{waiting ?? "Not screened"}</span>
        )}
        {c.summary && waiting && <span className="mt-1 text-11 font-medium text-amber-700 dark:text-amber-400">{waiting}</span>}
        {c.rejection?.outbox && <span className="mt-1 text-11 text-muted-foreground">{c.rejection.sentAt ? `Rejection sent · ${day(c.rejection.sentAt)}` : `Rejection in Outbox · ${c.rejection.outbox}`}</span>}
      </button>
    </li>
  );
}

