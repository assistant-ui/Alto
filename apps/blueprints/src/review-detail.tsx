// One hunch review (/r/<id>): Verify (the agent's hunches, each checked against the code, with evidence that opens in
// the diff) and Compare (Simon agrees or disagrees with each verdict with a one-line note, and adds hunches it missed
// or takes one back). Quiet like the rest: one tap records an answer, nothing moves on its own.
import { Button, cn, ConfirmButton, Input, Select } from "alto-ui";
import { LineCounts } from "alto-ui/diff";
import { errorText } from "alto-ui/error-text";
import { ErrorLine } from "alto-ui/kit/error-line";
import { escapes } from "alto-ui/keys";
import { useSentWords } from "alto-ui/sent-words";
import { useRef, useState } from "react";
import { MAX_ANSWER_NOTE } from "../shared/limits";
import type { Answer, Evidence, Hunch, Miss, Review } from "../backend/src/reviews-schema";
import { inline } from "./markdown";
import { call, Colophon, decider, Header, isOwner, Lede, Link, plural, post, Row, Screen, Section, Tag, Time } from "./page";
import { shortRef } from "./review-list";
import { keepMiss, keepNote, keptMiss, keptNote, thisVisit, refresh, setShown, signedOut } from "./state";
import { TooLong } from "./too-long";

type Shown = { review: Review; answers: Answer[]; misses: Miss[]; principles: string[] };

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

/** An answer as it was read: what a note is written against. */
type Was = Pick<Answer, "agree" | "note">;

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

/**
 * Review `id` read again once you answered. When the screen changed meanwhile, what's on it now is read once more, so an
 * older answer never has the last word.
 */
async function readAgain(id: number) {
  const onScreen = thisVisit();
  const s = onScreen();
  if (s?.name !== "review" || s.shown.review.id !== id) return;
  const fresh = await call<Shown>(`/reviews/${id}`);
  if (onScreen() === s) setShown({ ...s, shown: { ...s.shown, ...fresh } });
  else if (onScreen()) refresh();
  return fresh;
}

const ACTIONS = "flex flex-wrap items-center gap-2";
/** A hunch's note is typed apart for each answer: why you disagree is no note on agreeing. */
const noteOf = (hunch: Hunch, agree: boolean) => `${hunch.id} ${agree}`;

/** /r/<id>: Verify, then Compare. */
export function ReviewScreen({ data }: { data: ReviewData }) {
  /** The hunch whose note field is open, the answer it goes with (the one just sent, before the review reads it back), the note it opened with and the answer it changes, and what's typed on this page and not saved, by noteOf. A note that came along, or was typed before, is only in keptNote. */
  const [{ noting, typed }, setNotes] = useState<{ noting?: { hunch: string; agree: boolean; was?: string; base: Was }; typed: Readonly<Record<string, string | undefined>> }>({ typed: {} });
  /** The missed hunch as typed on this page; till then, what is kept of it (keptMiss) shows. */
  const [missTyped, setMiss] = useState<{ text: string; principle: string }>();
  /** Signed out: nothing they typed stays on the page. */
  const person = signedOut();
  const [by, setBy] = useState(person);
  if (by !== person) {
    setBy(person);
    setNotes({ typed: {} });
    setMiss(undefined);
  }
  /** The hunch whose answer is on its way (its buttons show it, nothing spins). */
  const [sending, setSending] = useState<string>();
  const [problem, setProblem] = useState<{ hunch: string; text: string }>();
  const [missBusy, setMissBusy] = useState(false);
  const [missProblem, setMissProblem] = useState<string>();
  const { review: r, answers, misses, principles } = data.shown;
  const miss = missTyped ?? keptMiss(r.id) ?? { text: "", principle: "" };
  const missText = miss.text;
  /** The missed hunch as it is now, for an add that answers. */
  const missNow = useRef(miss);
  missNow.current = miss;
  /** The principle picked, while the menu still offers it: one renamed or gone meanwhile reads and sends as none. */
  const picked = principles.includes(miss.principle) ? miss.principle : "";
  const id = r.id;
  const s = r.subject;
  /** Only the owner answers and adds misses: anyone else reads. */
  const owner = isOwner();

  const typeMiss = (next: typeof miss) => (keepMiss(id, next), setMiss(next));
  const { field: missField, sending: missGoes } = useSentWords<HTMLInputElement>(missText, (text) => typeMiss({ ...miss, text }), (left, was) => {
    // The principle goes with the words that were sent, unless another was picked since.
    const { principle } = missNow.current;
    const next = left ? { text: left, principle: principle === miss.principle ? "" : principle } : undefined;
    if (keptMiss(id)?.text === was) keepMiss(id, next);
    setMiss(next);
  });

  /** One tap: the answer is recorded (a disagreement opens the note field); the review is read again. */
  async function answer(h: Hunch, agree: boolean, said: Answer | undefined, note?: string, was?: Was) {
    if (sending) return;
    setSending(h.id);
    setProblem(undefined);
    try {
      const keep = note ?? (said?.agree === agree ? said.note : undefined);
      await post(`/reviews/${id}/answer`, { hunch: h.id, agree, ...(keep && { note: keep }), was });
      setSending(undefined);
      // Signed out meanwhile: what follows keeps no note of theirs.
      if (person !== signedOut()) return;
      // A disagreement opens its note field, with the note of the answer before it; a saved note closes it, unless other words were typed meanwhile (kept, not lost).
      const at = noteOf(h, agree);
      const draft = keptNote(id, at);
      // The answer before it is replaced, and its note with it: that is a draft now, unless one was typed under this answer.
      const carried = note === undefined && !agree && said?.agree && (draft ? draft.carried : !typed[at]?.trim()) ? said.note : undefined;
      if (carried) keepNote(id, at, { text: carried, carried: true });
      // It stays under its own answer too, for whoever goes back to that one, unless the field was changed there, or emptied.
      const back = said && said.agree !== agree ? noteOf(h, said.agree) : undefined;
      const there = back && keptNote(id, back);
      const replaced = back && typed[back] === undefined && (!there || there.carried || there.replaced) ? said?.note : undefined;
      if (back && replaced) keepNote(id, back, { text: replaced, replaced: true });
      if (note !== undefined && (draft?.text.trim() ?? note) === note) keepNote(id, at);
      setNotes((now) => {
        if (note === undefined && !agree) return { noting: { hunch: h.id, agree, was: said?.note, base: { agree, note: keep } }, typed: carried ? { ...now.typed, [at]: undefined } : now.typed };
        if (note !== undefined && (now.typed[at]?.trim() ?? note) !== note) return now;
        return { noting: now.noting?.hunch === h.id ? undefined : now.noting, typed: note === undefined ? now.typed : { ...now.typed, [at]: undefined } };
      });
      await readAgain(id);
    } catch (e) {
      setSending(undefined);
      setProblem({ hunch: h.id, text: errorText(e) });
      // Changed meanwhile: the note typed stays, now against the answer as it is (said in the problem).
      if (!was || (e as { code?: string }).code !== "changed") return;
      const now = (await readAgain(id).catch(() => undefined))?.answers.find((a) => a.hunch === h.id);
      if (now) setNotes((n) => (n.noting?.hunch === h.id ? { ...n, noting: { ...n.noting, base: now } } : n));
    }
  }

  async function addMiss() {
    const text = missText.trim();
    if (missBusy || !text) return;
    setMissBusy(true);
    setMissProblem(undefined);
    // What is sent stays in the field, whatever another window types meanwhile.
    setMiss(miss);
    const taken = missGoes();
    try {
      await post(`/reviews/${id}/miss`, { text, ...(picked && { principle: picked }) });
      // Kept until here: the answer may be lost, and the same words added again are still one.
      await taken();
      await readAgain(id);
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
      await readAgain(id);
    } catch (e) {
      setMissProblem(errorText(e));
    }
  }

  const answerOf = new Map(answers.map((a) => [a.hunch, a]));
  const judged = r.hunches.filter((h) => answerOf.has(h.id)).length;
  const sized = s.additions !== undefined || s.deletions !== undefined;
  const philosophy = r.philosophy.version ? `version ${r.philosophy.version}` : `its proposal #${r.philosophy.proposal}`;

  function noteField(h: Hunch, said: Answer | undefined) {
    const { agree, was = "", base } = noting!;
    const at = noteOf(h, agree);
    const draft = keptNote(id, at);
    const saved = (draft?.carried || draft?.replaced) && said?.agree === agree ? said.note : undefined;
    const text = typed[at] ?? saved ?? draft?.text ?? was;
    const skip = () => {
      keepNote(id, at);
      setNotes({ typed: { ...typed, [at]: undefined } });
    };
    const label = agree === false ? "Why? One line, optional." : "A note, one line.";
    return (
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          // As it was: nothing to save, and it may have changed in another window.
          if (agree === base.agree && text.trim() === (base.note ?? "")) return skip();
          if (text.trim().length <= MAX_ANSWER_NOTE) void answer(h, agree, said, text.trim(), { agree: base.agree, note: base.note });
        }}
      >
        <TooLong text={text} most={MAX_ANSWER_NOTE}>
          <Input
            autoFocus
            aria-label={label}
            placeholder={label}
            enterKeyHint="done"
            value={text}
            className="h-control-lg"
            onChange={(e) => {
              keepNote(id, at, { text: e.target.value });
              setNotes({ noting, typed: { ...typed, [at]: e.target.value } });
            }}
            onKeyDown={(e) => escapes(e) && skip()}
          />
        </TooLong>
        <div className={ACTIONS}>
          <Button type="submit" disabled={!!sending || text.trim().length > MAX_ANSWER_NOTE}>
            Save note
          </Button>
          <Button type="button" variant="ghost" className="text-muted-foreground" onClick={skip}>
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
            <Button variant="ghost" className="text-muted-foreground" onClick={() => setNotes({ noting: { hunch: h.id, agree: said.agree, was: said.note, base: said }, typed })}>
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
        {problem?.hunch === h.id && <ErrorLine className="text-sm">{problem.text}</ErrorLine>}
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
          <h3 className="mb-1 text-meta font-semibold text-brand">Needs {decider()}</h3>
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
        <Lede>{`${judged} of ${r.hunches.length} judged. ${owner ? "Add the hunches you had that it didn't: each" : "Each hunch the owner had that it didn't"} counts against its trust.`}</Lede>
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
              if (missText.trim().length <= MAX_ANSWER_NOTE) void addMiss();
            }}
          >
            <TooLong text={missText} most={MAX_ANSWER_NOTE}>
              <Input aria-label="A hunch you had that it missed" placeholder="A hunch you had that it missed" enterKeyHint="done" {...missField} className="h-control-lg" />
            </TooLong>
            <div className="flex gap-2">
              <Select aria-label="Its principle" value={picked} onChange={(e) => typeMiss({ ...miss, principle: e.target.value })} className="h-control-lg flex-1">
                <option value="">No principle</option>
                {principles.map((q) => (
                  <option key={q} value={q}>
                    {q}
                  </option>
                ))}
              </Select>
              <Button type="submit" size="lg" disabled={missBusy || !missText.trim() || missText.trim().length > MAX_ANSWER_NOTE}>
                {missBusy ? "Adding" : "Add"}
              </Button>
            </div>
            {missProblem && <ErrorLine className="text-sm">{missProblem}</ErrorLine>}
          </form>
        )}
      </Section>
      <Colophon>
        {"The answers feed trust per principle and future philosophy edits: "}
        <Link to="/r" className="underline underline-offset-2">
          Reviews
        </Link>
        .
      </Colophon>
    </Screen>
  );
}
