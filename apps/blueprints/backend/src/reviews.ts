// Hunch reviews, in the file's own SQLite: an agent's review of one change (a pull request, a commit or a range),
// judged against a philosophy blueprint, and the owner's review of that review. The loop it serves:
//
//   1. Verify     the agent checks each hunch against the code: fine (its hunch was wrong), problem, or exception
//                 (the code is right, and departs from the philosophy).
//   2. Compare    the owner reviews the change as usual and sets his hunches beside the agent's: agree or disagree
//                 with each verdict (a one-line note), and the hunches it missed.
//   3. Calibrate  a one-off divergence is error rate; the gardener reads them across reviews and proposes a
//                 philosophy edit only where one principle diverges again and again (no proposal comes from here).
//   4. Delegate   trust per principle over its last reviews (trust below), so the owner sees where his gate could
//                 loosen. Each hunch quotes the opening words of one line of the philosophy as it is now, kept as
//                 that line, or is "not in the philosophy" when no line covers it (filing refuses any other name), so
//                 one principle is counted under one name. An unwritten hunch also names the principle it rests on, in
//                 a few words. Trust counts every name under the line it opens as the philosophy is now, so reviews
//                 filed before a line changed join it; a name that opens no line is its own row, not written.
//                 A security restsOn is refused while the philosophy has "It is efficient and secure"; a restsOn no
//                 list knows files marked newName, for the gardener to classify.
//
// Agents file reviews (owner or editor, never the owner in person); only the owner in person answers and adds
// misses. A review is kept as filed; the owner's answers and misses are its own rows.
import type { Sql } from "./schema";
import { upTo, type Store } from "./store";
import { Refusal, refuse } from "./validate";
import { answerOf, initReviewsSchema, missOf, reviewOf, type Answer, type Body, type Miss, type Review, type ReviewSummary, type Trust } from "./reviews-schema";
import { computeTrust } from "./reviews-trust";
import { MAX_ANSWER_NOTE } from "../../shared/limits";
import { MAX_BODY, MAX_MISSES, badReview, hunchesOf, judgedOf, principlesOf, reviewText, subjectOf } from "./reviews-validate";

/** How many reviews a list answers at most, the newest. */
export const MOST_REVIEWS = 200;

export class Reviews {
  readonly #store: Store;
  readonly #sql: Sql;

  /** `sql` is the file's SQL, the store's too, for the reviews' own tables. */
  constructor(store: Store, sql: Sql) {
    this.#store = store;
    this.#sql = sql;
    initReviewsSchema(sql);
  }

  // Reads.

  get(id: number): Review | undefined {
    const [r] = this.#sql(`SELECT * FROM reviews WHERE id = ?`, id);
    return r && reviewOf(r);
  }

  answers(id: number): Answer[] {
    return this.#sql(`SELECT * FROM review_answers WHERE review = ? ORDER BY at`, id).map(answerOf);
  }

  misses(id: number): Miss[] {
    return this.#sql(`SELECT * FROM review_misses WHERE review = ? ORDER BY n`, id).map(missOf);
  }

  /** The newest MOST_REVIEWS, with the owner's counts, and whether there are more; one philosophy's, if named. */
  list(blueprint?: string): { reviews: ReviewSummary[]; more: boolean } {
    const { rows: reviews, more } = upTo(this.#sql, MOST_REVIEWS, reviewOf, `SELECT * FROM reviews ${blueprint ? "WHERE blueprint = ? " : ""}ORDER BY id DESC`, ...(blueprint ? [blueprint] : []));
    if (!reviews.length) return { reviews: [], more };
    // The same reviews by a subquery, not one bound id each: Durable Objects' SQLite takes at most 100 bound values.
    const these = blueprint ? `SELECT id FROM reviews WHERE blueprint = ? ORDER BY id DESC LIMIT ?` : `SELECT id FROM reviews ORDER BY id DESC LIMIT ?`;
    const bound = blueprint ? [blueprint, MOST_REVIEWS] : [MOST_REVIEWS];
    const answers = new Map<number, Answer[]>();
    for (const a of this.#sql(`SELECT review, hunch, agree FROM review_answers WHERE review IN (${these})`, ...bound)) {
      const list = answers.get(Number(a.review)) ?? [];
      list.push({ hunch: String(a.hunch), agree: Number(a.agree) === 1, by: "", at: 0 });
      answers.set(Number(a.review), list);
    }
    const misses = new Map<number, number>();
    for (const m of this.#sql(`SELECT review, count(*) AS n FROM review_misses WHERE review IN (${these}) GROUP BY review`, ...bound)) misses.set(Number(m.review), Number(m.n));
    const listed = reviews.map((r) => {
      const said = (answers.get(r.id) ?? []).filter((a) => r.hunches.some((h) => h.id === a.hunch));
      return {
        id: r.id,
        ref: r.ref,
        blueprint: r.philosophy.blueprint,
        kind: r.subject.kind,
        title: r.subject.title,
        url: r.subject.url,
        summary: r.summary,
        hunches: r.hunches.length,
        problems: r.hunches.filter((h) => h.verdict === "problem").length,
        exceptions: r.hunches.filter((h) => h.verdict === "exception").length,
        dropped: r.hunches.filter((h) => h.verdict === "fine").length,
        needsSimon: r.needsSimon.length,
        answered: said.length,
        agreed: said.filter((a) => a.agree).length,
        misses: misses.get(r.id) ?? 0,
        waiting: said.length < r.hunches.length,
        by: r.by,
        created: r.created,
        updated: r.updated,
      };
    });
    return { reviews: listed, more };
  }

  /** How many reviews were judged against a blueprint. */
  countFor(blueprint: string): number {
    return Number(this.#sql(`SELECT count(*) AS n FROM reviews WHERE blueprint = ?`, blueprint)[0]?.n ?? 0);
  }

  /**
   * Trust per principle (step 4): over each principle's last TRUST_WINDOW reviews that name it (in a hunch or a miss),
   * how often the code bore out its hunches (held, or dropped by the agent itself), and how often the owner agreed with
   * its verdicts, each miss counting against it. Newest principles last seen first.
   */
  trust(blueprint?: string): Trust {
    // Its reviews' answers and misses by a subquery, not one bound id each: Durable Objects' SQLite takes at most 100.
    const these = blueprint ? `SELECT id FROM reviews WHERE blueprint = ? ORDER BY id DESC LIMIT 1000` : `SELECT id FROM reviews ORDER BY id DESC LIMIT 1000`;
    const bound = blueprint ? [blueprint] : [];
    const reviews = this.#sql(`SELECT * FROM reviews WHERE id IN (${these}) ORDER BY id DESC`, ...bound).map(reviewOf);
    const answers = new Map<string, boolean>();
    const missed = new Map<number, Miss[]>();
    if (reviews.length) {
      for (const a of this.#sql(`SELECT review, hunch, agree FROM review_answers WHERE review IN (${these})`, ...bound)) answers.set(`${a.review}:${a.hunch}`, Number(a.agree) === 1);
      for (const m of this.#sql(`SELECT * FROM review_misses WHERE review IN (${these}) ORDER BY n`, ...bound)) {
        const list = missed.get(Number(m.review)) ?? [];
        list.push(missOf(m));
        missed.set(Number(m.review), list);
      }
    }
    return computeTrust(reviews, answers, missed, (bp, proposal) => this.principles(bp, proposal));
  }

  // Writes.

  /**
   * The principles of a philosophy as it is now, or of the pending proposal of it that a review read before its first
   * version. A spec, or a proposal of another blueprint, has none.
   */
  principles(blueprint: string, proposal?: number): string[] {
    const bp = this.#store.get(blueprint);
    if (bp) return bp.kind === "philosophy" ? principlesOf(bp.text) : [];
    const p = proposal ? this.#store.proposal(proposal) : undefined;
    return p?.blueprint === blueprint && p.kind === "philosophy" ? principlesOf(p.text) : [];
  }

  /** An agent files a review: each hunch names a principle of the philosophy as it is now. Its change on the feed is `reviewed`. */
  file(input: Record<string, unknown>, by: string, via: string): Review {
    const now = Date.now();
    const subject = subjectOf(input.subject);
    const philosophy = judgedOf(input.philosophy);
    const principles = this.principles(philosophy.blueprint, philosophy.proposal);
    if (!principles.length) badReview("bad-review", `${philosophy.blueprint} is no philosophy here: philosophy.blueprint names the one the review read.`);
    const body: Body = {
      subject,
      philosophy,
      summary: reviewText(input.summary, "summary", 800)!,
      needsSimon: (input.needsSimon === undefined ? [] : Array.isArray(input.needsSimon) ? input.needsSimon : badReview("bad-review", "needsSimon is a list.")).map((n, i) => reviewText(n, `needsSimon[${i}]`, 300, { line: true })!),
      hunches: hunchesOf(input.hunches, principles, philosophy.blueprint),
    };
    if (body.needsSimon.length > 10) badReview("bad-review", "At most 10 needsSimon lines.");
    const json = JSON.stringify(body);
    if (json.length > MAX_BODY) throw new Refusal(413, "too-big", `A review is at most ${MAX_BODY.toLocaleString("en-US")} characters, and a good one is far shorter.`);
    const ref = subject.kind === "pr" ? `${subject.repo}#${subject.number}` : `${subject.repo}@${subject.range}`;
    this.#store.room("reviews");
    const who = by;
    const [row] = this.#sql(`INSERT INTO reviews (ref, blueprint, body, by, via, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *`, ref, body.philosophy.blueprint, json, who, via, now, now);
    const review = reviewOf(row!);
    const h = review.hunches;
    this.#store.record("reviewed", review.philosophy.blueprint, 0, {
      review: review.id,
      ref,
      title: subject.title,
      by: who,
      summary: review.summary,
      hunches: h.length,
      problems: h.filter((x) => x.verdict === "problem").length,
      exceptions: h.filter((x) => x.verdict === "exception").length,
      needsSimon: review.needsSimon.length,
    }, now);
    return review;
  }

  /** The owner agrees or disagrees with one hunch's verdict (again: the new answer stands). */
  answer(id: number, o: { hunch: unknown; agree: unknown; note?: unknown; was?: unknown; by: string }): { answer: Answer; complete: boolean } {
    const now = Date.now();
    const review = this.get(id) ?? fail404();
    const hunch = review.hunches.find((h) => h.id === o.hunch) ?? badReview("bad-hunch", "Name one of this review's hunches.");
    if (typeof o.agree !== "boolean") badReview("bad-answer", "agree is true or false.");
    const note = reviewText(o.note, "A note", MAX_ANSWER_NOTE, { optional: true, line: true });
    // `was`: the answer as its changer read it; changed since (another window), refused. What is there already is no change.
    const had = o.was === undefined ? undefined : this.answers(id).find((a) => a.hunch === hunch.id);
    const is = (a: { agree?: unknown; note?: unknown }) => had!.agree === a.agree && had!.note === a.note;
    if (had && !is({ agree: o.agree, note }) && !is(o.was ?? {})) refuse(409, "changed", `Your answer changed while you had it open. It reads now: ${had.agree ? "Agree" : "Disagree"}${had.note ? `, ${had.note}` : ""}`);
    this.#sql(
      `INSERT INTO review_answers (review, hunch, agree, note, by, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (review, hunch) DO UPDATE SET agree = excluded.agree, note = excluded.note, by = excluded.by, at = excluded.at`,
      id,
      hunch.id,
      o.agree ? 1 : 0,
      note ?? null,
      o.by,
      now,
    );
    this.#sql(`UPDATE reviews SET updated = ? WHERE id = ?`, now, id);
    const answers = this.answers(id).filter((a) => review.hunches.some((h) => h.id === a.hunch));
    const complete = answers.length === review.hunches.length;
    const answer: Answer = { hunch: hunch.id, agree: o.agree as boolean, ...(note && { note }), by: o.by, at: now };
    this.#store.record("answered", review.philosophy.blueprint, 0, {
      review: id,
      ref: review.ref,
      title: review.subject.title,
      hunch: hunch.id,
      principle: hunch.principle,
      verdict: hunch.verdict,
      agree: answer.agree,
      ...(note && { note }),
      complete,
      answered: answers.length,
      agreed: answers.filter((a) => a.agree).length,
      hunches: review.hunches.length,
      misses: this.misses(id).length,
    }, now);
    return { answer, complete };
  }

  /** A hunch the owner had that the review didn't: one line, and its principle if any. It counts against trust, once: added again (an answer lost), the one there answers. */
  miss(id: number, o: { text: unknown; principle?: unknown; by: string }): Miss {
    const now = Date.now();
    const review = this.get(id) ?? fail404();
    const line = reviewText(o.text, "The hunch", MAX_ANSWER_NOTE, { line: true })!;
    const principle = reviewText(o.principle, "Its principle", 160, { optional: true, line: true })?.replace(/\.$/, "");
    const misses = this.misses(id);
    const there = misses.find((m) => m.text === line && m.principle === principle);
    if (there) return there;
    if (misses.length >= MAX_MISSES) throw new Refusal(429, "too-many", `A review keeps at most ${MAX_MISSES} missed hunches.`);
    const n = Number(this.#sql(`SELECT coalesce(max(n), 0) AS n FROM (SELECT n FROM review_misses WHERE review = ? UNION ALL SELECT n FROM review_misses_taken WHERE review = ?)`, id, id)[0]?.n ?? 0) + 1;
    this.#sql(`INSERT INTO review_misses (review, n, text, principle, by, at) VALUES (?, ?, ?, ?, ?, ?)`, id, n, line, principle ?? null, o.by, now);
    this.#sql(`UPDATE reviews SET updated = ? WHERE id = ?`, now, id);
    const miss: Miss = { id: `m${n}`, text: line, ...(principle && { principle }), by: o.by, at: now };
    const answered = this.answers(id).filter((a) => review.hunches.some((h) => h.id === a.hunch)).length;
    this.#store.record("missed", review.philosophy.blueprint, 0, { review: id, ref: review.ref, title: review.subject.title, miss: miss.id, text: line, ...(principle && { principle }), complete: answered === review.hunches.length, answered, hunches: review.hunches.length }, now);
    return miss;
  }

  /** The owner takes a miss back (a slip, the wrong principle): it stops counting against trust, and the feed says so. */
  unmiss(id: number, miss: string, by: string): string {
    const now = Date.now();
    const review = this.get(id) ?? fail404();
    const [gone] = this.#sql(`DELETE FROM review_misses WHERE review = ? AND n = ? RETURNING n`, id, Number(miss.slice(1)));
    if (!gone) throw new Refusal(404, "not-found", "No such miss.");
    this.#sql(`INSERT INTO review_misses_taken (review, n) VALUES (?, ?)`, id, gone.n);
    this.#sql(`UPDATE reviews SET updated = ? WHERE id = ?`, now, id);
    this.#store.record("missed", review.philosophy.blueprint, 0, { review: id, ref: review.ref, title: review.subject.title, miss, removed: true, by }, now);
    return miss;
  }
}

const fail404 = (): never => {
  throw new Refusal(404, "not-found", "No such review.");
};
