// The page's hunch reviews (backend/src/reviews.ts): the loop's steps as Simon meets them.
//   /r        Delegate: trust per principle over its last reviews; Calibrate: the philosophy edits waiting; the reviews
//   /r/<id>   one review. Verify: the agent's hunches, each checked against the code, with evidence that opens in the
//             diff. Compare: Simon agrees or disagrees with each verdict (a one-line note), and adds hunches it missed
//             (or takes one back).
// He still reviews the change himself; this page is where his hunches meet the agent's. Quiet like the rest: one tap
// records an answer, nothing moves on its own.
import { Button, cn, ConfirmButton, Input, Select } from "alto-ui";
import { escapes } from "alto-ui/keys";
import { LineCounts } from "alto-ui/diff";
import { errorText } from "alto-ui/error-text";
import { useEffect, useRef, useState } from "react";
import type { Answer, Evidence, Hunch, Miss, PrincipleTrust, Review, ReviewSummary, Trust } from "../backend/src/reviews";
import { inline } from "./markdown";
import { call, Colophon, Header, isOwner, Lede, Link, plural, post, Quiet, Row, Screen, Section, Tag, Time } from "./page";

type Shown = { review: Review; answers: Answer[]; misses: Miss[]; principles: string[] };
type OpenProposal = { id: number; blueprint: string; reason: string; by: string; status: string; updated: number };


/** A change's short name: board#684, nomos@9d4b912, nomos@9d4b912..f6a17b4. */
function shortRef(ref: string): string {
  const m = /^[^/]+\/([^#@]+)([#@])(.+)$/.exec(ref);
  if (!m) return ref;
  const tail = m[2] === "@" ? m[3]!.split("..").map((s) => s.slice(0, 7)).join("..") : m[3];
  return `${m[1]}${m[2]}${tail}`;
}

/** What a review found, in a few words. */
function tally(r: Pick<ReviewSummary, "problems" | "exceptions" | "hunches">): string {
  const parts = [r.problems && plural(r.problems, "problem"), r.exceptions && plural(r.exceptions, "exception")].filter(Boolean);
  return `${parts.length ? `${parts.join(", ")} in ` : "Nothing wrong in "}${plural(r.hunches, "hunch", "hunches")}`;
}

/** A review in a list. */
export function ReviewRow({ r }: { r: ReviewSummary }) {
  return (
    <Row
      to={`/r/${r.id}`}
      title={
        <>
          {`${shortRef(r.ref)} `}
          <span className="font-normal">{r.title}</span>
        </>
      }
      line={r.summary}
      meta={
        <>
          {`${tally(r)} · `}
          <Time at={r.created} />
          {` · ${r.answered === r.hunches ? "judged" : r.answered ? `${r.answered} of ${r.hunches} judged` : "not judged yet"}`}
          {r.misses ? ` · ${plural(r.misses, "miss", "misses")}` : ""}
          {r.needsSimon ? " · needs you" : ""}
        </>
      }
    />
  );
}

const percent = (x: number | null) => (x === null ? "" : `${Math.round(x * 100)}%`);

function TrustRow({ t }: { t: Omit<PrincipleTrust, "principle" | "unwritten"> & { principle: string; unwritten?: boolean } }) {
  const judged = t.answered + t.missed;
  return (
    <Row
      title={
        <>
          {t.principle}
          {t.unwritten && <Tag>not written yet</Tag>}
        </>
      }
      line={judged ? [t.answered && `You agreed with ${t.agreed} of ${plural(t.answered, "verdict")}`, t.missed && `it missed ${plural(t.missed, "hunch", "hunches")} of yours`].filter(Boolean).join("; ").replace(/^i/, "I") : "Not judged yet"}
      meta={`Over ${plural(t.reviews, "review")} · ${t.held} of ${plural(t.hunches, "hunch", "hunches")} held up against the code`}
      aside={judged ? <span className="font-semibold tabular-nums">{percent(t.agreement)}</span> : undefined}
    />
  );
}

export type ReviewsData = { reviews: ReviewSummary[]; trust: Trust; open: OpenProposal[] };

/** /r's reviews, trust per principle, and the philosophy edits the gardener proposed from them. */
export async function loadReviews(): Promise<ReviewsData> {
  const { reviews, trust } = await call<{ reviews: ReviewSummary[]; trust: Trust }>("/reviews");
  const philosophies = [...new Set(reviews.map((r) => r.blueprint))];
  const open = (await Promise.all(philosophies.map((b) => call<{ proposals: OpenProposal[] }>(`/proposals?status=pending&blueprint=${b}`).then((r) => r.proposals)))).flat();
  return { reviews, trust, open };
}

export function ReviewsScreen({ data: { reviews, trust, open } }: { data: ReviewsData }) {
  const waiting = reviews.filter((r) => r.waiting);
  const judged = reviews.filter((r) => !r.waiting);
  return (
    <Screen header={<Header title="Reviews" back="/" />}>
      {reviews.length ? (
        <>
          <Section title="Delegate">
            <Lede>{`How often you agree with the reviewer, per principle, over its last ${trust.window} reviews. Each hunch it missed counts against it.`}</Lede>
            <TrustRow t={{ ...trust.overall, principle: "Every principle" }} />
            {trust.principles.map((t) => (
              <TrustRow key={t.principle} t={t} />
            ))}
          </Section>
          <Section title="Calibrate">
            <Lede>One disagreement is noise. When you keep disagreeing on one principle, an agent can propose a philosophy edit.</Lede>
            {open.length ? (
              open.map((o) => (
                <Row
                  key={o.id}
                  to={`/b/${o.blueprint}?p=${o.id}`}
                  line={o.reason}
                  meta={
                    <>
                      {`${o.by} · `}
                      <Time at={o.updated} />
                    </>
                  }
                />
              ))
            ) : (
              <Quiet className="my-1">No philosophy edits wait for you.</Quiet>
            )}
          </Section>
          {waiting.length > 0 && (
            <Section title="Waiting for you">
              {waiting.map((r) => (
                <ReviewRow key={r.id} r={r} />
              ))}
            </Section>
          )}
          {judged.length > 0 && (
            <Section title="Judged" quiet>
              {judged.map((r) => (
                <ReviewRow key={r.id} r={r} />
              ))}
            </Section>
          )}
        </>
      ) : (
        <Quiet>No reviews yet. An agent files one for each change it reviews, for you to compare with your own hunches.</Quiet>
      )}
    </Screen>
  );
}

// One review.

/** GitHub's anchor for a file in a diff: the sha-256 of its path. */
async function diffAnchor(path: string): Promise<string | undefined> {
  try {
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(path)));
    return `diff-${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  } catch {
    return undefined;
  }
}

/** Where a piece of evidence opens: the line in the change's diff, or the file at its head. */
function evidenceHref(r: Review, e: Evidence, anchors: Map<string, string>): string | undefined {
  const s = r.subject;
  if (!e.path || !/^https:\/\/github\.com\//.test(s.url)) return undefined;
  const base = s.url.replace(/[?#].*$/, "").replace(/\/+$/, "");
  const anchor = anchors.get(e.path);
  if (e.changed && anchor) return `${s.kind === "pr" ? `${base.replace(/\/(files|commits)$/, "")}/files` : base}#${anchor}${e.line ? `R${e.line}` : ""}`;
  if (s.head) return `https://github.com/${s.repo}/blob/${s.head}/${e.path.split("/").map(encodeURIComponent).join("/")}${e.line ? `#L${e.line}` : ""}`;
  return undefined;
}

export type ReviewData = { shown: Shown; anchors: Map<string, string> };

export async function loadReview(id: number): Promise<ReviewData> {
  const shown = await call<Shown>(`/reviews/${id}`);
  const paths = [...new Set(shown.review.hunches.flatMap((h) => h.evidence.flatMap((e) => (e.path ? [e.path] : []))))];
  const anchors = new Map<string, string>();
  await Promise.all(
    paths.map(async (path) => {
      const a = await diffAnchor(path);
      if (a) anchors.set(path, a);
    }),
  );
  return { shown, anchors };
}

const ACTIONS = "flex flex-wrap items-center gap-2";

/** /r/<id>: Verify, then Compare. */
export function ReviewScreen({ data }: { data: ReviewData }) {
  const [shown, setShown] = useState(data.shown);
  /** Which read of the review is the newest: one that answers after a newer one (or the page's) never has the last word. */
  const reads = useRef(0);
  useEffect(() => {
    reads.current++;
    setShown(data.shown);
  }, [data]);
  const readAgain = async () => {
    const n = ++reads.current;
    const fresh = await call<Shown>(`/reviews/${data.shown.review.id}`);
    if (n === reads.current) setShown((old) => ({ ...old, ...fresh }));
  };
  /** The hunch whose note field is open, the answer it goes with (the one just sent, before the review reads it back), and what's typed in it. */
  const [noting, setNoting] = useState<{ hunch: string; agree: boolean; text: string }>();
  /** The hunch whose answer is on its way (its buttons show it, nothing spins). */
  const [sending, setSending] = useState<string>();
  const [problem, setProblem] = useState<{ hunch: string; text: string }>();
  const [missText, setMissText] = useState("");
  const [missPrinciple, setMissPrinciple] = useState("");
  const [missBusy, setMissBusy] = useState(false);
  /** What the missed-hunch field holds now: an add that answers clears only the words it sent. */
  const missNow = useRef({ text: missText, principle: missPrinciple });
  missNow.current = { text: missText, principle: missPrinciple };
  const [missProblem, setMissProblem] = useState<string>();
  const { review: r, answers, misses, principles } = shown;
  /** The principle picked, while the menu still offers it: one renamed or gone meanwhile reads and sends as none. */
  const picked = principles.includes(missPrinciple) ? missPrinciple : "";
  const id = r.id;
  const s = r.subject;
  /** Only the owner answers and adds misses (backend/src/index.ts): anyone else reads. */
  const owner = isOwner();

  /** One tap: the answer is recorded (a disagreement opens the note field); the review is read again. */
  async function answer(h: Hunch, agree: boolean, said: Answer | undefined, note?: string) {
    if (sending) return;
    setSending(h.id);
    setProblem(undefined);
    try {
      const keep = note ?? (said?.agree === agree ? said.note : undefined);
      await post(`/reviews/${id}/answer`, { hunch: h.id, agree, ...(keep && { note: keep }) });
      setSending(undefined);
      // A disagreement opens its note field; a saved note closes it, unless more was typed meanwhile (kept, not lost).
      setNoting((now) =>
        note === undefined ? (!agree ? { hunch: h.id, agree, text: said?.note ?? "" } : now?.hunch === h.id ? undefined : now) : now?.hunch === h.id && now.text.trim() === note ? undefined : now,
      );
      await readAgain();
    } catch (e) {
      setSending(undefined);
      setProblem({ hunch: h.id, text: errorText(e) });
    }
  }

  async function addMiss() {
    const text = missText.trim();
    if (missBusy || !text) return;
    setMissBusy(true);
    setMissProblem(undefined);
    try {
      await post(`/reviews/${id}/miss`, { text, ...(picked && { principle: picked }) });
      if (missNow.current.text.trim() === text) {
        setMissText("");
        setMissPrinciple("");
      }
      await readAgain();
    } catch (e) {
      setMissProblem(errorText(e));
    }
    setMissBusy(false);
  }

  /** A miss taken back (a slip): it stops counting against trust. */
  async function removeMiss(m: Miss) {
    setMissProblem(undefined);
    try {
      await post(`/reviews/${id}/miss/${m.id}/remove`, {});
      await readAgain();
    } catch (e) {
      setMissProblem(errorText(e));
    }
  }

  const answerOf = new Map(answers.map((a) => [a.hunch, a]));
  const judged = r.hunches.filter((h) => answerOf.has(h.id)).length;
  const sized = s.additions !== undefined || s.deletions !== undefined;
  const philosophy = r.philosophy.version ? `version ${r.philosophy.version}` : `its proposal #${r.philosophy.proposal}`;

  function noteField(h: Hunch, said: Answer | undefined) {
    const field = noting!;
    const label = field.agree === false ? "Why? One line, optional." : "A note, one line.";
    return (
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void answer(h, field.agree, said, field.text.trim());
        }}
      >
        <Input
          autoFocus
          aria-label={label}
          placeholder={label}
          maxLength={300}
          enterKeyHint="done"
          value={field.text}
          className="h-control-lg"
          onChange={(e) => setNoting({ ...field, text: e.target.value })}
          onKeyDown={(e) => escapes(e) && setNoting(undefined)}
        />
        <div className={ACTIONS}>
          <Button type="submit" disabled={!!sending}>
            Save note
          </Button>
          <Button type="button" variant="ghost" className="text-muted-foreground" onClick={() => setNoting(undefined)}>
            Skip
          </Button>
        </div>
      </form>
    );
  }

  function judge(h: Hunch, said: Answer | undefined) {
    const busy = sending === h.id;
    const open = noting?.hunch === h.id;
    const button = (agree: boolean) => (
      <Button
        variant="outline"
        aria-pressed={said?.agree === agree}
        disabled={!!sending}
        className={agree ? "aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground" : "aria-pressed:border-transparent aria-pressed:bg-destructive/10 aria-pressed:text-destructive dark:aria-pressed:bg-destructive/20"}
        onClick={() => void answer(h, agree, said)}
      >
        {busy && said?.agree !== agree ? (agree ? "Agreeing" : "Disagreeing") : agree ? "Agree" : "Disagree"}
      </Button>
    );
    return (
      <div className="mt-2.5 flex flex-col gap-2">
        <div className={ACTIONS}>
          {button(true)}
          {button(false)}
          {said && !open && (
            <Button variant="ghost" className="text-muted-foreground" onClick={() => setNoting({ hunch: h.id, agree: said.agree, text: said.note ?? "" })}>
              {said.note ? "Edit note" : "Add a note"}
            </Button>
          )}
        </div>
        {open && noteField(h, said)}
        {said?.note && !open && (
          <p className="text-muted-foreground">
            <span className="font-medium text-foreground">You</span>
            {`: ${said.note}`}
          </p>
        )}
        {problem?.hunch === h.id && <p className="text-sm text-destructive">{problem.text}</p>}
      </div>
    );
  }

  function hunchView(h: Hunch) {
    const from = h.found ? r.hunches.find((x) => x.id === h.found) : undefined;
    const label = { fine: "Fine", problem: "Problem", exception: "Exception" }[h.verdict];
    const tone = { fine: "text-muted-foreground", problem: "text-destructive", exception: "text-brand" }[h.verdict];
    return (
      <section key={h.id} id={h.id} className="space-y-2 border-b py-4 [overflow-wrap:break-word]">
        <p className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 text-meta text-muted-foreground">
          <span className={cn("font-semibold", tone)}>{label}</span>
          <span>{h.restsOn ?? h.principle}</span>
          {h.unwritten && <Tag>not written yet</Tag>}
        </p>
        <h3 className="font-semibold">{inline(h.hunch)}</h3>
        {from && <p className="text-meta text-muted-foreground">{`Came up while checking: ${from.hunch}`}</p>}
        <p>{inline(h.why)}</p>
        {h.fix && (
          <p>
            <strong className="font-semibold">Fix: </strong>
            {inline(h.fix)}
          </p>
        )}
        {h.philosophy && (
          <p>
            <strong className="font-semibold">The philosophy should say: </strong>
            {inline(h.philosophy)}
          </p>
        )}
        {h.underTheHood && (
          <p>
            <strong className="font-semibold">Under the hood: </strong>
            {inline(h.underTheHood)}
          </p>
        )}
        {h.evidence.length > 0 && (
          <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
            {h.evidence.map((e, i) => {
              const at = e.path ? `${e.path}${e.line ? `:${e.line}` : ""}` : undefined;
              const href = evidenceHref(r, e, data.anchors);
              const place = at ? (
                href ? (
                  <a href={href} target="_blank" rel="noopener noreferrer">
                    <code className="inline-code text-foreground">{at}</code>
                  </a>
                ) : (
                  <code className="inline-code">{at}</code>
                )
              ) : undefined;
              return (
                <li key={i}>
                  {place}
                  {place ? " " : undefined}
                  {inline(e.text)}
                </li>
              );
            })}
          </ul>
        )}
        {owner && judge(h, answerOf.get(h.id))}
      </section>
    );
  }

  return (
    <Screen header={<Header title={shortRef(r.ref)} back="/r" />}>
      <header className="mb-4">
        <p className="mb-1 text-meta font-medium text-muted-foreground">{`${s.kind === "pr" ? "Pull request" : s.range?.includes("..") ? "Commits" : "Commit"} · ${s.repo}`}</p>
        <h2 className="mb-1 text-heading">
          <a href={s.url} target="_blank" rel="noopener noreferrer" className="inline-link">
            {s.title}
          </a>
        </h2>
        <p className="text-meta text-muted-foreground">
          {[s.author && `${s.author}${s.agent ? " (an agent)" : ""}`, s.state].filter(Boolean).join(" · ")}
          {sized && (
            <>
              {s.author || s.state ? " · " : ""}
              <LineCounts add={s.additions ?? 0} del={s.deletions ?? 0} />
              {s.files !== undefined ? ` in ${plural(s.files, "file")}` : ""}
            </>
          )}
        </p>
      </header>
      {r.needsSimon.length > 0 && (
        <section className="mb-4 border-l-2 border-brand/60 pl-3.5">
          <h3 className="mb-1 text-meta font-semibold text-brand">Needs you</h3>
          <ul className="list-disc space-y-1 pl-5">
            {r.needsSimon.map((n, i) => (
              <li key={i}>{inline(n)}</li>
            ))}
          </ul>
        </section>
      )}
      <p className="mb-2 text-base leading-6">{inline(r.summary)}</p>
      <Colophon top>
        {`${r.by} · `}
        <Time at={r.created} />
        {` · judged against the philosophy, ${philosophy}`}
      </Colophon>
      <Section title="Verify">
        <Lede>Its hunches in order of importance, each checked against the code. Fine means its hunch was wrong.</Lede>
        {r.hunches.map(hunchView)}
      </Section>
      <Section title="Compare">
        <Lede>{`You judged ${judged} of ${r.hunches.length}. Add the hunches you had that it didn't: each counts against its trust.`}</Lede>
        {misses.map((m) => (
          <Row
            key={m.id}
            line={m.text}
            meta={
              <>
                {`${m.principle ?? "No principle"} · `}
                <Time at={m.at} />
              </>
            }
            aside={
              owner && (
                <ConfirmButton ask="Remove?" className="-my-0.5" onConfirm={() => void removeMiss(m)}>
                  Remove
                </ConfirmButton>
              )
            }
          />
        ))}
        {owner && (
          <form
            className="mt-3 flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void addMiss();
            }}
          >
            <Input aria-label="A hunch you had that it missed" placeholder="A hunch you had that it missed" maxLength={300} enterKeyHint="done" value={missText} className="h-control-lg" onChange={(e) => setMissText(e.target.value)} />
            <div className="flex gap-2">
              <Select aria-label="Its principle" value={picked} onChange={(e) => setMissPrinciple(e.target.value)} className="h-control-lg flex-1">
                <option value="">No principle</option>
                {principles.map((q) => (
                  <option key={q} value={q}>
                    {q}
                  </option>
                ))}
              </Select>
              <Button type="submit" size="lg" disabled={missBusy || !missText.trim()}>
                {missBusy ? "Adding" : "Add"}
              </Button>
            </div>
            {missProblem && <p className="text-sm text-destructive">{missProblem}</p>}
          </form>
        )}
      </Section>
      <Colophon>
        {"Your answers feed trust per principle and future philosophy edits: "}
        <Link to="/r" className="underline underline-offset-2">
          Reviews
        </Link>
        .
      </Colophon>
    </Screen>
  );
}
