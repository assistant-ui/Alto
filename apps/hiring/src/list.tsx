// The list: the candidates in the four places of progress.ts (columns where it is wide, one under the other on a phone),
// each with the line that says where they stand. Those who wait for the person come first: in their column, and on a phone
// before all places. The open roles are a filter.
import { ArrowUpRight, BriefcaseBusiness, ChevronRight, Ellipsis, RefreshCw } from "lucide-react";
import { Button, cn, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "alto-ui";
import { showMarks } from "alto-ui/hidden-marks";
import { useMinute } from "alto-ui/use-minute";
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import type { State } from "../backend/src/host";
import { candidateLabel, profileLine, ROLE_BUCKETS, roleTitle, type Listed } from "../shared/hiring";
import { byTurn, callsOf, placeName, PLACES, reached, standing, type Place, type Standing } from "../shared/progress";
import { DecideButtons, Line, Proof, type Decide } from "./decide";
import { GithubGlance, type ReadGithub } from "./github";
import { agentOf, ago, Minute, NameMissing } from "./parts";

export type Filter = { role: string | null };
type Row = { c: Listed; s: Standing };
/** Of what is done and decided, only the last days' show at first. */
const RECENT_MS = 3 * 86_400_000;
const waits = ({ s }: Row) => s.turn === "you" && !s.later;

/** `top`: how far down it was, for when it comes back from a candidate. */
export function List({ state, filter, setFilter, top, ask, onOpen, decide, onRoles }: { state: State; filter: Filter; setFilter: (next: (was: Filter) => Filter) => void; top: RefObject<number>; ask: ReadGithub; onOpen: (key: string) => void; decide: Decide; onRoles: () => void }) {
  const { rolesSync, settings } = state;
  useMinute();
  const now = Date.now();
  const listRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (listRef.current) listRef.current.scrollTop = top.current;
  }, [top]);
  const minute = Math.floor(now / 60_000);
  const all = useMemo(() => state.candidates.map((c): Row => ({ c, s: standing(c, settings, Date.now()) })).sort((a, b) => byTurn(a.s, b.s)), [state.candidates, settings, minute]);
  const shown = filter.role ? all.filter(({ c }) => c.role === filter.role) : all;
  const open = all.filter(({ s }) => s.place !== "decided");
  const roles = [...state.roles.filter((r) => r.open), ...ROLE_BUCKETS].filter((r) => r.id === filter.role || open.some(({ c }) => c.role === r.id));
  const you = shown.filter(waits).length;

  return (
    <div className="flex h-full min-h-0 flex-col" data-hiring-view>
      <header className="flex h-12 shrink-0 items-center gap-2 pr-3 pl-[calc(0.75rem+var(--mark-space,0px))]">
        <h1 className="text-15 font-semibold tracking-tight">Hiring</h1>
        {all.length > 0 && <p className="text-sm text-muted-foreground" data-hiring-you>{you ? `${you} ${you === 1 ? "waits" : "wait"} for you` : "Nobody waits for you"}</p>}
        <div className="ml-auto flex items-center gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" className="text-muted-foreground" aria-label="More" data-hiring-menu>
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuItem onSelect={onRoles}>
                <RefreshCw />
                <span className="flex flex-col">
                  Read the job pages again
                  {rolesSync && <span className="text-xs text-muted-foreground">{rolesSync.error ? "Couldn't read a job page" : <Minute>{(at) => `Read ${ago(rolesSync.at, at)}`}</Minute>}</span>}
                </span>
              </DropdownMenuItem>
              {settings.links?.map(({ label, url }) => (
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
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-3 pt-1 pb-10 sm:px-4">
          {all.length > 0 && roles.length > 1 && (
            <div role="toolbar" aria-label="Roles" className="-mx-3 flex gap-1.5 overflow-x-auto px-3 [scrollbar-width:none] sm:-mx-4 sm:px-4" data-hiring-roles>
              <Chip pressed={!filter.role} onClick={() => setFilter(() => ({ role: null }))}>
                All
                <span className="font-normal tabular-nums">{open.length}</span>
              </Chip>
              {roles.map((r) => (
                <Chip key={r.id} pressed={filter.role === r.id} onClick={() => setFilter((f) => ({ role: f.role === r.id ? null : r.id }))}>
                  {r.title}
                  <span className="font-normal tabular-nums">{open.filter(({ c }) => c.role === r.id).length}</span>
                </Chip>
              ))}
            </div>
          )}
          {all.length === 0 ? (
            <div className="flex flex-col items-center rounded-xl px-6 py-10 text-center">
              <span className="flex size-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                <BriefcaseBusiness className="size-5" />
              </span>
              <h2 className="mt-4 text-sm font-medium">No candidates yet</h2>
              <p className="mt-1 max-w-sm text-sm text-balance text-muted-foreground">Applications land here as {agentOf(settings)} adds them.</p>
            </div>
          ) : (
            <>
            {you > 0 && (
              <section className="@4xl:hidden" aria-label="Waits for you" data-hiring-first>
                <ul className="flex flex-col gap-1.5">
                  {shown.filter(waits).map((r) => (
                    <Card key={r.c.key} {...r} state={state} ask={ask} onOpen={() => onOpen(r.c.key)} decide={decide} placed />
                  ))}
                </ul>
              </section>
            )}
            <div className="grid grid-cols-1 gap-6 @4xl:grid-cols-4 @4xl:gap-4" data-hiring-board>
              {PLACES.map((place) => (
                <Column key={place} place={place} rows={shown.filter(({ s }) => s.place === place)} state={state} now={now} ask={ask} onOpen={onOpen} decide={decide} />
              ))}
            </div>
            </>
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

const minutesOf = (place: Place, state: State) => {
  const m = place === "first" || place === "second" ? callsOf(state.settings)[place === "first" ? 0 : 1]!.minutes : undefined;
  return m === undefined ? undefined : m % 60 ? `${m} min` : `${m / 60} h`;
};

function Column({ place, rows, state, now, ask, onOpen, decide }: { place: Place; rows: Row[]; state: State; now: number; ask: ReadGithub; onOpen: (key: string) => void; decide: Decide }) {
  const [every, setEvery] = useState(false);
  // Under Decided: those who had a call, or may have had one, from all of it.
  const [called, setCalled] = useState(false);
  const withCall = place === "decided" ? rows.filter(({ c }) => reached(c, now).calls.length) : [];
  const old = place === "decided" ? rows.filter(({ s }) => s.turn === "none" && !s.press && now - Date.parse(s.since) > RECENT_MS) : [];
  // Nobody left who had one (another role is picked): the button is gone, and so is what it did.
  const only = called && withCall.length > 0;
  const shown = only ? withCall : every ? rows : rows.filter((r) => !old.includes(r));
  const minutes = minutesOf(place, state);
  return (
    <section className="flex min-w-0 flex-col" data-hiring-column={place}>
      <h2 className="mb-2 flex items-baseline gap-1.5 px-0.5 text-sm font-medium">
        {placeName(place, state.settings)}
        {minutes && <span className="text-xs font-normal text-muted-foreground">{minutes}</span>}
        <span className="ml-auto text-xs font-normal text-muted-foreground tabular-nums"><span className="@4xl:hidden">{rows.filter((r) => !waits(r)).length - old.length || ""}</span>
          <span className="hidden @4xl:inline">{rows.length - old.length || ""}</span>
        </span>
      </h2>
      {withCall.length > 0 && (
        <div className="mb-2 flex">
          <Chip pressed={only} onClick={() => setCalled(!only)}>
            Had a call
            <span className="font-normal tabular-nums">{withCall.length}</span>
          </Chip>
        </div>
      )}
      {shown.length ? (
        <ul className="flex flex-col gap-1.5">
          {shown.map((r) => (
            <Card key={r.c.key} {...r} state={state} ask={ask} onOpen={() => onOpen(r.c.key)} decide={decide} />
          ))}
        </ul>
      ) : (
        <p className="px-0.5 text-xs text-muted-foreground @4xl:rounded-xl @4xl:border @4xl:border-dashed border-foreground/[0.08] @4xl:px-3 @4xl:py-2.5">No one here.</p>
      )}
      {old.length > 0 && !only && (
        <button type="button" aria-expanded={every} onClick={() => setEvery((x) => !x)} className="mt-1.5 flex items-center gap-1 self-start rounded-md px-1 py-1.5 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50" data-hiring-earlier>
          <ChevronRight className={cn("size-3.5 transition-transform", every && "rotate-90")} aria-hidden />
          {every ? "Only the last days" : `${old.length} earlier`}
        </button>
      )}
    </section>
  );
}

/** One who waits for the person has what it takes to decide on it; the others their name and their line. */
function Card({ c, s, state, ask, onOpen, decide, placed }: Row & { state: State; ask: ReadGithub; onOpen: () => void; decide: Decide; /** It stands outside its place, and names it. */ placed?: boolean }) {
  const you = waits({ c, s });
  const role = roleTitle(c.role, state.roles);
  const about = c.profile ? profileLine(c.profile) : c.location;
  return (
    <li className={cn("rounded-xl border transition-colors", you && !placed && "hidden @4xl:block", you ? "border-foreground/15 bg-card shadow-xs" : "border-foreground/[0.07] hover:border-foreground/15")} data-hiring-candidate={c.key}>
      <button type="button" onClick={onOpen} className="flex w-full min-w-0 flex-col rounded-xl px-3 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
        <span className="flex w-full min-w-0 items-baseline gap-2">
          <span className={cn("min-w-0 flex-1 truncate text-sm", you ? "font-semibold" : "font-medium")}>{candidateLabel(c)}</span>
          {placed && <span className="shrink-0 text-xs text-muted-foreground">{placeName(s.place, state.settings)}</span>}
        </span>
        <Line s={s} settings={state.settings} className="mt-0.5 text-sm leading-snug" />
        <NameMissing c={c} />
        {c.reason && s.place === "decided" && <span className="mt-0.5 line-clamp-2 text-xs text-foreground/80">{showMarks(c.reason)}</span>}
        <span className="mt-1 w-full truncate text-xs text-muted-foreground">{[role, about && showMarks(about)].filter(Boolean).join(" · ")}</span>
        {you && s.place === "screening" && <GithubGlance c={c} ask={ask} />}
      </button>
      {you && s.press && (!state.settings.approve || s.press === "screened") && (
        <div className="flex flex-col gap-2 px-3 pb-2.5">
          {s.press === "screened" && <Proof c={c} />}
          {!state.settings.approve && <DecideButtons c={c} s={s} settings={state.settings} decide={decide} />}
        </div>
      )}
    </li>
  );
}
