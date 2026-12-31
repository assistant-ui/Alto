// The /r hunch reviews screen: Delegate (trust per principle over its last reviews), Calibrate (the philosophy edits
// waiting), and the reviews. Quiet like the rest: nothing moves on its own.
import type { PrincipleTrust, ReviewSummary, Trust } from "../backend/src/reviews-schema";
import { call, decider, Header, isOwner, Lede, plural, Quiet, Row, Screen, Section, Tag, Time } from "./page";

type OpenProposal = { id: number; blueprint: string; reason: string; by: string; status: string; updated: number };

/** A change's short name: board#684, nomos@9d4b912, nomos@9d4b912..f6a17b4. */
export function shortRef(ref: string): string {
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
          {r.needsSimon ? ` · needs ${decider()}` : ""}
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
      line={judged ? [t.answered && `${isOwner() ? "You" : "The owner"} agreed with ${t.agreed} of ${plural(t.answered, "verdict")}`, t.missed && `it missed ${plural(t.missed, "hunch", "hunches")}`].filter(Boolean).join("; ").replace(/^i/, "I") : "Not judged yet"}
      meta={`Over ${plural(t.reviews, "review")} · ${t.held} of ${plural(t.hunches, "hunch", "hunches")} held up against the code`}
      aside={judged ? <span className="font-semibold tabular-nums">{percent(t.agreement)}</span> : undefined}
    />
  );
}

export type ReviewsData = { reviews: ReviewSummary[]; more?: boolean; trust: Trust; open: OpenProposal[] };

/** /r's reviews, trust per principle, and the philosophy edits the gardener proposed from them. */
export async function loadReviews(): Promise<ReviewsData> {
  const { reviews, more, trust } = await call<{ reviews: ReviewSummary[]; more?: boolean; trust: Trust }>("/reviews");
  const philosophies = [...new Set(reviews.map((r) => r.blueprint))];
  const open = (await Promise.all(philosophies.map((b) => call<{ proposals: OpenProposal[] }>(`/proposals?status=pending&blueprint=${b}`).then((r) => r.proposals)))).flat();
  return { reviews, more, trust, open };
}

export function ReviewsScreen({ data: { reviews, more, trust, open } }: { data: ReviewsData }) {
  const waiting = reviews.filter((r) => r.waiting);
  const judged = reviews.filter((r) => !r.waiting);
  return (
    <Screen header={<Header title="Reviews" back="/" />}>
      {reviews.length ? (
        <>
          <Section title="Delegate">
            <Lede>{`How often ${isOwner() ? "you agree" : "the owner agrees"} with the reviewer, per principle, over its last ${trust.window} reviews. Each hunch it missed counts against it.`}</Lede>
            <TrustRow t={{ ...trust.overall, principle: "Every principle" }} />
            {trust.principles.map((t) => (
              <TrustRow key={t.principle} t={t} />
            ))}
          </Section>
          <Section title="Calibrate">
            <Lede>One disagreement is noise. When they keep coming on one principle, an agent can propose a philosophy edit.</Lede>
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
              <Quiet className="my-1">No philosophy edits wait for {decider()}.</Quiet>
            )}
          </Section>
          {waiting.length > 0 && (
            <Section title={`Waiting for ${decider()}`}>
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
          {more && <Quiet>{`Only the newest ${reviews.length} reviews are here.`}</Quiet>}
        </>
      ) : (
        <Quiet>{`No reviews yet. An agent files one for each change it reviews, to compare with ${isOwner() ? "your" : "the owner's"} own hunches.`}</Quiet>
      )}
    </Screen>
  );
}
