// A craft run's progress on its page (shared/craft.ts): Craft Anything's four steps with the one it's on, what it
// says it's doing, the questions and approvals it waits on, which the page answers, and its checks with the pictures
// each took. The pictures come through the LiveWorker (worker.fetch): only people on the file may see them, and a plain
// <img src> carries no sign-in.
import type { LiveWorker } from "@alto-os/sdk";
import { Button, Input, PANEL, cn } from "alto-ui";
import { errorText } from "alto-ui/error-text";
import { ErrorLine } from "alto-ui/kit/error-line";
import { formatSize } from "alto-ui/files";
import { AppWindow, Check, ChevronRight, CircleCheck, CircleX, ImageOff, LoaderCircle, X } from "lucide-react";
import { useEffect, useState } from "react";
import { STEPS, type Answer, type Card, type Check as Checked, type Progress, type Step } from "../shared/craft";
import type { Run } from "../shared/runs";
import { keepAnswer, keptAnswer, useTurn } from "./composer";
import { plural } from "./words";

const ORDER = Object.keys(STEPS) as Step[];

/** An answer in words, as the card shows it once it's given. */
const answerText = (a: Answer) => (a.allow === undefined ? (a.choice ?? a.text ?? "") : a.allow ? (a.always ? "Always allowed" : "Allowed") : "Not allowed");

/** A craft run's progress: its steps, what Craft Anything says, the cards it waits on, its checks and the app it made. */
export function CraftPanel({ run, progress, loading, worker, answer }: { run: Run; progress?: Progress; loading: boolean; worker: Pick<LiveWorker, "fetch">; answer?: (card: string, answer: Answer) => Promise<unknown> }) {
  // Only a running run can take an answer: once it ends, every card is an earlier one.
  const waits = (c: Card) => run.status === "running" && !c.closed;
  const open = progress?.cards.filter(waits) ?? [];
  const closed = progress?.cards.filter((c) => !waits(c)) ?? [];
  // The newest round first: it's the one the build stands at.
  const checks = [...(progress?.checks ?? [])].reverse();
  // What is kept became somebody else's: the cards start again with theirs.
  const turn = useTurn();
  return (
    <section aria-label="Craft Anything" className={cn(PANEL, "mt-4 flex flex-col gap-4")}>
      <Steps run={run} step={progress?.step} />
      <Said run={run} progress={progress} loading={loading} />
      {open.map((card) => (
        <CardBox key={`${turn} ${card.id}`} run={run.id} card={card} answer={answer && ((a) => answer(card.id, a))} />
      ))}
      {closed.length > 0 && (
        <details className="group text-meta">
          <summary className="flex w-fit cursor-pointer list-none items-center gap-1 text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
            <ChevronRight aria-hidden className="size-3.5 transition-transform group-open:rotate-90" />
            {plural(closed.length, "earlier question")}
          </summary>
          <ul className="mt-2 flex flex-col gap-1.5 pl-4.5">
            {closed.map((c) => (
              <li key={c.id} className="[overflow-wrap:anywhere]">
                {c.title}
                <span className="text-muted-foreground">{` · ${c.answer ? answerText(c.answer) : "Not answered here"}`}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {checks.length > 0 && (
        <section aria-label="Checks" className="flex flex-col gap-3">
          <h2 className="text-meta font-medium text-muted-foreground">Checks</h2>
          {checks.map((c, i) => (
            <CheckBox key={checks.length - i} run={run} check={c} worker={worker} />
          ))}
        </section>
      )}
    </section>
  );
}

/** The four steps in a row: the ones behind ticked, the one Craft Anything is on marked. */
function Steps({ run, step }: { run: Run; step?: Step }) {
  // A finished run is past every step; otherwise it's on the one Craft Anything last said, or none yet.
  const at = run.status === "done" ? ORDER.length : step ? ORDER.indexOf(step) : -1;
  return (
    <ol aria-label="Steps" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-meta">
      {ORDER.map((s, i) => {
        const past = i < at;
        const now = i === at;
        return (
          <li key={s} aria-current={now ? "step" : undefined} className={cn("flex items-center gap-2", past || now ? "text-foreground" : "text-muted-foreground", now && "font-medium")}>
            {i > 0 && <span aria-hidden className={cn("h-px w-3 sm:w-6", past || now ? "bg-foreground/30" : "bg-foreground/10")} />}
            <span aria-hidden className={cn("flex size-4 items-center justify-center rounded-full", past ? "bg-foreground/[0.08]" : "border border-foreground/15")}>
              {past ? <Check className="size-2.5" strokeWidth={3} /> : now && <span className={cn("size-1.5 rounded-full", run.status === "failed" ? "bg-destructive" : "bg-brand", run.status === "running" && "animate-pulse")} />}
            </span>
            {STEPS[s]}
          </li>
        );
      })}
    </ol>
  );
}

/** What Craft Anything says it's doing, or why there's nothing yet; and the app it made, once it's signed. */
function Said({ run, progress, loading }: { run: Run; progress?: Progress; loading: boolean }) {
  if (loading) {
    return (
      <p className="flex items-center gap-2 text-muted-foreground">
        <LoaderCircle aria-hidden className="size-4 animate-spin" />
        Loading…
      </p>
    );
  }
  const waiting = run.status === "queued" ? "Waits for a runner." : run.status === "running" ? "Starting Craft Anything…" : undefined;
  if (!progress && !waiting && !run.app) return null;
  return (
    <div className="flex flex-col gap-1">
      <p className={cn(!progress && "text-muted-foreground")}>{progress?.label ?? waiting}</p>
      {progress?.note && <p className="text-meta whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{progress.note}</p>}
      {run.app && (
        <p className="flex items-center gap-1.5 text-meta text-muted-foreground">
          <AppWindow aria-hidden className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">{`Built ${run.app.name}, ${formatSize(run.app.size)}, signed as ${run.app.did.slice(0, 16)}…`}</span>
        </p>
      )}
    </div>
  );
}

/**
 * A question or approval Craft Anything waits on, with its answers (none for a viewer, who can't answer); once answered,
 * what was said and whether it went.
 */
function CardBox({ run, card, answer }: { run: number; card: Card; answer?: (answer: Answer) => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  // What was typed and not sent comes back after a reload or another page of Bakeoff.
  const [typed, setTyped] = useState(() => keptAnswer(run, card.id));
  // The answer given here, until the run's document has it.
  const [given, setGiven] = useState<Answer>();
  const said = card.answer ?? given;
  const send = (a: Answer) => {
    if (!answer) return;
    setBusy(true);
    setProblem(undefined);
    answer(a)
      .then(
        () => {
          keepAnswer(run, card.id, "");
          setGiven(a);
        },
        (e: unknown) => setProblem(errorText(e)),
      )
      .finally(() => setBusy(false));
  };
  // Long choices wrap rather than run off a phone's width.
  const choice = "h-auto min-h-control max-w-full py-1 text-left whitespace-normal";
  return (
    <div role="group" aria-label={card.title} className="flex flex-col gap-2 rounded-lg border border-foreground/[0.1] p-3">
      <p className="font-medium [overflow-wrap:anywhere]">{card.title}</p>
      {card.detail && <p className="text-meta whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{card.detail}</p>}
      {said ? (
        <p className="text-meta">
          {answerText(said)}
          <span className="text-muted-foreground">{card.sent ? " · Sent" : ` · Sends at Craft Anything's next look${card.taken ? `, unless “${answerText(card.taken)}” got there first` : ""}`}</span>
        </p>
      ) : !answer ? (
        <p className="text-meta text-muted-foreground">Not answered yet</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {card.kind === "approval" ? (
              <>
                <Button size="sm" disabled={busy} onClick={() => send({ allow: true })}>
                  Allow
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => send({ allow: true, always: true })}>
                  Always allow
                </Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => send({ allow: false })}>
                  Don't allow
                </Button>
              </>
            ) : (
              card.choices.map((c) => (
                <Button key={c} size="sm" variant="outline" className={choice} disabled={busy} onClick={() => send({ choice: c })}>
                  {c}
                </Button>
              ))
            )}
          </div>
          {card.kind === "question" && card.text && (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (typed.trim()) send({ text: typed });
              }}
            >
              <Input aria-label="Answer" placeholder={card.choices.length ? "Or write an answer" : "Your answer"} value={typed} disabled={busy} className="h-control" onChange={(e) => {
                  setTyped(e.target.value);
                  keepAnswer(run, card.id, e.target.value);
                }}
              />
              <Button type="submit" size="sm" variant="outline" disabled={busy || !typed.trim()}>
                Send
              </Button>
            </form>
          )}
        </>
      )}
      {problem && !said && <ErrorLine className="text-meta">{problem}</ErrorLine>}
    </div>
  );
}

/** One check: its round, how close the build came, whether it passed, what it claimed and the pictures it took. */
function CheckBox({ run, check, worker }: { run: Run; check: Checked; worker: Pick<LiveWorker, "fetch"> }) {
  const Mark = check.passed ? CircleCheck : CircleX;
  return (
    <article aria-label={`Round ${check.round}: ${check.check}`} className="flex flex-col gap-2 border-t pt-3">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-meta [overflow-wrap:anywhere]">
        <Mark aria-hidden className={cn("size-3.5 shrink-0", check.passed ? "text-emerald-600 dark:text-emerald-400" : "text-destructive")} />
        <span className="font-medium">{`Round ${check.round}`}</span>
        <span className="text-muted-foreground">{check.check}</span>
        {check.similarity !== undefined && <span className="text-muted-foreground tabular-nums">{`${Math.round(check.similarity)}% similar`}</span>}
        <span className={check.passed ? "text-emerald-700 dark:text-emerald-400" : "text-destructive"}>{check.passed ? "Passed" : "Didn't pass"}</span>
      </p>
      {check.note && <p className="text-meta whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{check.note}</p>}
      {check.claims.length > 0 && (
        <ul aria-label="Claims" className="flex flex-col gap-1 text-meta">
          {check.claims.map((c, i) => {
            const Icon = c.passed ? Check : X;
            return (
              <li key={i} className="flex gap-1.5">
                <Icon aria-label={c.passed ? "Holds" : "Doesn't hold"} className={cn("mt-px size-3.5 shrink-0", c.passed ? "text-emerald-600 dark:text-emerald-400" : "text-destructive")} />
                <span className="[overflow-wrap:anywhere]">
                  {c.title}
                  {c.detail && <span className="text-muted-foreground">{` · ${c.detail}`}</span>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {check.images.length > 0 && (
        <ul aria-label="Pictures" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {check.images.map((name) => (
            <li key={name}>
              <Picture run={run} round={check.round} name={name} worker={worker} />
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

/**
 * A check's picture, fetched through the LiveWorker into an object URL (let go when it's no longer shown), in a box
 * whose size is kept while it loads. Labelled by the width it was taken at when its name says it
 * (round-1-screenshot-1440.png).
 */
function Picture({ run, round, name, worker }: { run: Run; round: number; name: string; worker: Pick<LiveWorker, "fetch"> }) {
  const [shown, setShown] = useState<{ url?: string; failed?: boolean }>({});
  useEffect(() => {
    let live = true;
    let url: string | undefined;
    setShown({});
    worker
      .fetch(`/runs/${run.id}/images/${name}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`${name}: ${res.status}`);
        const blob = await res.blob();
        if (!live) return;
        url = URL.createObjectURL(blob);
        setShown({ url });
      })
      .catch(() => live && setShown({ failed: true }));
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [run.id, name, worker]);
  const width = /-(\d{3,4})\.\w+$/.exec(name)?.[1];
  const label = width ? `${width} px` : name.replace(/\.\w+$/, "");
  return (
    <figure className="flex flex-col gap-1">
      <div className="aspect-[4/3] overflow-hidden rounded-md border border-foreground/[0.08] bg-foreground/[0.04]">
        {shown.url ? (
          <img src={shown.url} alt={`Round ${round}, ${label}`} className="size-full object-cover object-top" />
        ) : shown.failed ? (
          <span className="flex size-full items-center justify-center gap-1.5 text-meta text-muted-foreground">
            <ImageOff aria-hidden className="size-3.5" />
            Didn't load
          </span>
        ) : (
          <span aria-hidden className="block size-full animate-pulse bg-foreground/[0.04]" />
        )}
      </div>
      <figcaption className="text-caption text-muted-foreground tabular-nums">{label}</figcaption>
    </figure>
  );
}
