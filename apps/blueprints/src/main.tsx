// Blueprints' page: for reading, and for going through what agents changed, one change at a time. The list of
// blueprints (philosophies and specs), and what waits for you first: proposals to decide, and edits to look at. One
// blueprint as a page of text, under its constraints; every change as a plain file diff, and a revision as only what
// changed since you last looked at it. An edit is in effect already: it looks good, or goes back with your comment to
// the agent that made it. A proposal is acknowledged in one tap; rejecting and sending back take a line. Each decision
// moves on to the next change that waits. The page reads again as the file changes (its Statewire state, mcp.ts),
// without moving what you're reading; nothing spins. Everything is read from and written to the file's LiveWorker
// (backend/src/index.ts); nothing is kept here. Drawn with appos-ui, as nomOS and the Board are.
//
// Routes (the page's own paths, so a shell can open one: appos:navigate):
//   /                    what waits for you, the blueprints, the reviews, what went back to its author
//   /b/<id>              a blueprint, read whole; ?p=<n> puts that change in front, as its diff
//   /b/<id>/history      its versions (who made each, why, when), what wasn't taken, and removing it
//   /b/<id>/v/<n>        version n, as its diff from the one before
//   /r                   hunch reviews: trust per principle, the philosophy edits waiting, the reviews (reviews.tsx)
//   /r/<n>               one review: its hunches, your agree or disagree on each, and the hunches it missed
import "./styles.css";
import { appos } from "appos-client";
import { cloudTransport } from "appos-statewire/client";
import { Button, Textarea } from "appos-ui";
import { History } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire } from "statewire";
import { unified } from "../backend/src/diff";
import type { ReviewSummary } from "../backend/src/reviews";
import type { Blueprint, Constraint, Note, Proposal, VersionMeta } from "../backend/src/store";
import { DiffView, tally } from "./diffview";
import { inline, render } from "./markdown";
import { call, Colophon, errorText, go, Header, keepPlace, Link, liveWorker, onNavigate, Page, post, Quiet, reportSelection, Row, Screen, Section, setMarkSpace, setWorker, Tag, Time } from "./page";
import { loadReview, loadReviews, ReviewRow, ReviewScreen, ReviewsScreen, type ReviewData, type ReviewsData } from "./reviews";

type Listed = Omit<Blueprint, "text"> & { waiting: number; back: number; reads: number; summary: string };
type Summary = Omit<Proposal, "text"> & { title: string; removal?: true; rule?: string };
type View = { proposal: Proposal; notes: Note[]; conflict: boolean; diff: string; seen: number; since?: string };
type Page = {
  blueprint: (Omit<Blueprint, "text" | "garden"> & { text?: undefined }) | null;
  id: string;
  version?: number;
  text?: string;
  previous?: string;
  removed?: true;
  constraints: Constraint[];
  open: View[];
  history: VersionMeta[];
  reviews?: number;
};

// Routing.

type Route =
  | { name: "list" }
  | { name: "blueprint"; id: string; focus?: number }
  | { name: "history"; id: string }
  | { name: "version"; id: string; version: number }
  | { name: "reviews" }
  | { name: "review"; id: number };
function routeOf(loc: Location): Route {
  const p = loc.pathname;
  if (p === "/r") return { name: "reviews" };
  let m = /^\/r\/(\d{1,12})$/.exec(p);
  if (m) return { name: "review", id: Number(m[1]) };
  m = /^\/b\/([a-z0-9][a-z0-9-]{0,39})\/history$/.exec(p);
  if (m) return { name: "history", id: m[1]! };
  m = /^\/b\/([a-z0-9][a-z0-9-]{0,39})\/v\/(\d{1,9})$/.exec(p);
  if (m) return { name: "version", id: m[1]!, version: Number(m[2]) };
  m = /^\/b\/([a-z0-9][a-z0-9-]{0,39})$/.exec(p);
  if (m) {
    const f = new URLSearchParams(loc.search).get("p");
    return { name: "blueprint", id: m[1]!, ...(f && /^\d+$/.test(f) && { focus: Number(f) }) };
  }
  return { name: "list" };
}

/** The review bar's open field: a comment, or a rejection's reason. */
type Asking = { kind: "comment" | "reject"; text: string };
/** A constraint you're writing: a new one, or one you change (its id). */
type Rule = { id?: number; text: string };
/**
 * A blueprint, the change in front, what waits for you (everywhere, in order), and what's open on screen: the review
 * bar's field, a constraint you're writing, an action on its way (its button shows it, nothing spins), what that
 * action said went wrong. `whole`: the whole change in front, not only what's new since you last looked. What came in
 * while you read: `newer`, a version newer than the text on screen; `revised`, the change in front as it is now.
 */
type BlueprintShown = { name: "blueprint"; page: Page; waiting: Summary[]; front?: View; whole?: boolean; asking?: Asking; rule?: Rule; busy?: boolean; failed?: string; newer?: number; revised?: View };
type HistoryShown = { name: "history"; id: string; page: Page; closed: Summary[]; removing?: boolean; busy?: boolean; failed?: string };
/** What a route shows, read whole before it replaces what's on screen. */
type Shown =
  | { name: "list"; blueprints: Listed[]; waiting: Summary[]; back: Summary[]; reviews: ReviewSummary[] }
  | BlueprintShown
  | HistoryShown
  | { name: "version"; id: string; version: number; page: Page }
  | ({ name: "reviews" } & ReviewsData)
  | ({ name: "review" } & ReviewData)
  | { name: "problem"; text: string; back?: string };

async function blueprintShown(id: string, focus?: number): Promise<BlueprintShown> {
  const [page, { waiting }] = await Promise.all([call<Page>(`/blueprints/${id}`), call<{ waiting: Summary[] }>("/blueprints")]);
  // The change asked for: an open one, or any other (an edit that waits, one from its history).
  let front = page.open.find((v) => v.proposal.id === focus);
  if (focus !== undefined && !front) {
    const v = await call<View>(`/proposals/${focus}`);
    if (v.proposal.blueprint === id) front = v;
  }
  return { name: "blueprint", page, waiting, ...(front && { front }) };
}

async function load(route: Route): Promise<Shown> {
  switch (route.name) {
    case "list": {
      const [list, { reviews }] = await Promise.all([call<{ blueprints: Listed[]; waiting: Summary[]; back: Summary[] }>("/blueprints"), call<{ reviews: ReviewSummary[] }>("/reviews")]);
      return { name: "list", ...list, reviews };
    }
    case "blueprint":
      return blueprintShown(route.id, route.focus);
    case "history": {
      const [page, closed] = await Promise.all([call<Page>(`/blueprints/${route.id}`), call<{ proposals: Summary[] }>(`/proposals?status=all&blueprint=${route.id}`)]);
      return { name: "history", id: route.id, page, closed: closed.proposals };
    }
    case "version":
      return { name: "version", id: route.id, version: route.version, page: await call<Page>(`/blueprints/${route.id}?version=${route.version}`) };
    case "reviews":
      return { name: "reviews", ...(await loadReviews()) };
    case "review":
      return { name: "review", ...(await loadReview(route.id)) };
  }
}

let shown: Shown | undefined;
let setShown: (s: Shown) => void = () => {};
/** Reads the route on screen again, as a navigation does. */
let reread: () => void = () => {};
/** The blueprint on screen, changed by `patch` (the review bar's field, a constraint, an action, its failure). */
function patch(p: Partial<BlueprintShown>) {
  if (shown?.name === "blueprint") setShown({ ...shown, ...p });
}
function patchHistory(p: Partial<HistoryShown>) {
  if (shown?.name === "history") setShown({ ...shown, ...p });
}

/**
 * What changed in the file while it is on screen, read in without moving what you're reading: rows that came in above
 * keep the one you're on in place (keepPlace); a blueprint's text stays as you opened it, and the change in front stays
 * as you read it, with what's newer one tap away. Nothing is read in while you write or an action is on its way.
 */
async function refresh() {
  const s = shown;
  if (!s || s.name === "problem" || (s.name === "blueprint" && (s.busy || s.asking || s.rule)) || (s.name === "history" && (s.busy || s.removing))) return;
  let next: Shown;
  try {
    next = await load(routeOf(location));
  } catch {
    // Quiet: the next change reads again.
    return;
  }
  if (shown !== s) return;
  if (next.name === "blueprint" && s.name === "blueprint") next = mergedIn(s, next);
  const fresh = next;
  keepPlace(() => setShown(fresh));
}

function mergedIn(old: BlueprintShown, fresh: BlueprintShown): BlueprintShown {
  if (old.front) {
    const f = fresh.front;
    const same = f && f.proposal.revision === old.front.proposal.revision && f.proposal.status === old.front.proposal.status;
    return { ...old, page: { ...old.page, open: fresh.page.open, constraints: fresh.page.constraints }, waiting: fresh.waiting, revised: same ? undefined : f };
  }
  if (fresh.page.version === old.page.version) return { ...fresh, whole: old.whole };
  return { ...old, page: { ...old.page, open: fresh.page.open }, waiting: fresh.waiting, newer: fresh.page.blueprint?.version };
}

// What a change is, in words.

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A change's tag in a list: what kind of decision it asks for (an edit, the common case, has none). */
function tagOf(p: Summary): string | undefined {
  if (p.kind === "constraint") return p.target === undefined ? "new constraint" : p.removal ? "constraint removal" : "constraint change";
  if (p.removal) return "removal";
  if (p.base === 0 && p.status === "pending") return "new";
  return undefined;
}

/** What the change in front is, and where it stands, for the review bar's kicker. */
function whatOf(p: Proposal): string {
  if (p.edit) {
    if (p.status === "applied") return `Edit, version ${p.version}, in effect: look at it`;
    if (p.status === "returned") return `Edit, version ${p.version}, back with ${p.by} for your comment`;
    if (p.status === "acknowledged") return `Edit, version ${p.version}: you said it looks good`;
    return `Edit, version ${p.version}, ${p.status}`;
  }
  if (p.status === "returned") return `Proposal, back with ${p.by} for your comment`;
  if (p.status !== "pending") return `Proposal, ${p.status}`;
  if (p.kind === "constraint") return p.target === undefined ? "New constraint: waits for you" : p.text ? "Constraint change: waits for you" : "Constraint removal: waits for you";
  if (!p.text) return "Removal: waits for you";
  if (p.base === 0) return "New philosophy: waits for you";
  return "Philosophy change: waits for you";
}

// The list.

function ListScreen({ s }: { s: Extract<Shown, { name: "list" }> }) {
  const { blueprints, waiting, back, reviews } = s;
  const unjudged = reviews.filter((r) => r.waiting);
  const titles = new Map(blueprints.map((b) => [b.id, b.title]));
  const change = (p: Summary, meta: string) => {
    const tag = tagOf(p);
    return (
      <Row
        key={p.id}
        to={`/b/${p.blueprint}?p=${p.id}`}
        title={
          <>
            {titles.get(p.blueprint) ?? p.title}
            {tag && <Tag>{tag}</Tag>}
          </>
        }
        line={p.reason}
        meta={
          <>
            {`${p.by} · `}
            <Time at={p.updated} />
            {meta}
          </>
        }
      />
    );
  };
  const group = (title: string, list: Listed[]) =>
    list.length > 0 && (
      <Section title={title}>
        {list.map((b) => (
          <Row
            key={b.id}
            to={`/b/${b.id}`}
            title={
              <>
                {b.title}
                {b.waiting > 0 && <Tag>{plural(b.waiting, "change")}</Tag>}
              </>
            }
            line={b.summary || undefined}
            meta={
              <>
                {`Version ${b.version} · `}
                <Time at={b.updated} />
              </>
            }
          />
        ))}
      </Section>
    );
  return (
    <Screen header={<Header title="Blueprints" />}>
      {waiting.length > 0 && <Section title="Waiting for you">{waiting.map((p) => change(p, `${p.edit ? ` · version ${p.version}` : ""}${p.revision > 1 ? " · revised" : ""}`))}</Section>}
      {group("Philosophy", blueprints.filter((b) => b.kind === "philosophy"))}
      {group("Specs", blueprints.filter((b) => b.kind === "spec"))}
      {!blueprints.length && <Quiet>No blueprints yet. Agents write specs and propose philosophies here.</Quiet>}
      {reviews.length > 0 && (
        <Section title="Reviews">
          {unjudged.slice(0, 5).map((r) => (
            <ReviewRow key={r.id} r={r} />
          ))}
          <Row to="/r" line={unjudged.length > 5 ? `All ${reviews.length} reviews, and how often you agree` : "All reviews, and how often you agree"} />
        </Section>
      )}
      {back.length > 0 && (
        <Section title="Sent back with your comment" quiet>
          {back.map((p) => change(p, ` · waits for ${p.by}`))}
        </Section>
      )}
    </Screen>
  );
}

// A blueprint, and a change in front.

const kindLine = (kind: "philosophy" | "spec" | undefined) => (kind === "philosophy" ? "A philosophy: only you change it." : "A spec: agents edit it, and you look at each change.");
const changeWords = (added: number, removed: number) => [added && `${added} line${added === 1 ? "" : "s"} added`, removed && `${removed} removed`].filter(Boolean).join(", ") || "no line changes";

/** The change that waits after `id` in the order you go through them (`was`), as `now` has them; else the first. */
function nextOf(was: Summary[], now: Summary[], id: number): Summary | undefined {
  const at = was.findIndex((w) => w.id === id);
  const left = new Set(now.map((w) => w.id));
  return (at < 0 ? [] : was.slice(at + 1)).map((w) => now.find((x) => x.id === w.id)).find((w) => w && left.has(w.id)) ?? now.find((w) => w.id !== id);
}
const open = (p: Pick<Summary, "blueprint" | "id">) => go(`/b/${p.blueprint}?p=${p.id}`, true);

/** A decision on the change in front, then the next change that waits for you (or the list, once nothing does). */
async function act(p: Proposal, path: string, body: unknown) {
  if (shown?.name !== "blueprint") return;
  const was = shown.waiting;
  const id = shown.page.id;
  patch({ busy: true, failed: undefined });
  try {
    await post(`/proposals/${p.id}/${path}`, body);
    const { waiting } = await call<{ waiting: Summary[] }>("/blueprints");
    const next = nextOf(was, waiting, p.id);
    if (next) open(next);
    else go("/", true);
  } catch (e) {
    const failed = errorText(e);
    // It may have changed meanwhile (revised, decided elsewhere): read it again, keep the words typed.
    const asking = shown?.name === "blueprint" ? shown.asking : undefined;
    try {
      setShown({ ...(await blueprintShown(id, p.id)), asking, failed });
    } catch {
      // The failure above says enough.
      patch({ busy: false, failed });
    }
  }
}
const acknowledge = (p: Proposal) => act(p, "acknowledge", { revision: p.revision });
const comment = (p: Proposal, text: string) => act(p, "comment", { revision: p.revision, text });
const reject = (p: Proposal, note: string) => act(p, "reject", { revision: p.revision, ...(note && { note }) });

function AskForm({ p, field, busy }: { p: Proposal; field: Asking; busy?: boolean }) {
  const label = field.kind === "comment" ? `What should change? It goes back to ${p.by}.` : "Why not? (optional)";
  const ready = !busy && (field.kind === "reject" || !!field.text.trim());
  return (
    <form
      className="flex basis-full flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        if (field.kind === "comment") void comment(p, field.text.trim());
        else void reject(p, field.text.trim());
      }}
    >
      <Textarea
        autoFocus
        aria-label={label}
        placeholder={label}
        rows={3}
        maxLength={4000}
        value={field.text}
        onChange={(e) => patch({ asking: { ...field, text: e.target.value } })}
        onKeyDown={(e) => {
          if (e.key === "Escape") patch({ asking: undefined });
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit();
        }}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="lg" disabled={!ready} className="max-sm:flex-1">
          {busy ? (field.kind === "comment" ? "Sending back" : "Rejecting") : field.kind === "comment" ? "Send back" : "Reject"}
        </Button>
        <Button type="button" size="lg" variant="outline" className="max-sm:flex-1" onClick={() => patch({ asking: undefined })}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function ReviewBar({ s, hunks, nextHunk }: { s: BlueprintShown; hunks: number; nextHunk: () => void }) {
  const { page: data, front, asking: field, busy, failed, waiting } = s;
  const sheet = "mx-auto flex max-w-2xl flex-col gap-2.5 px-gutter py-3";
  const kicker = "text-meta font-medium text-muted-foreground";
  if (!front) {
    // Reading it whole: what waits for you here is one tap away, and so is a version that came in since.
    const here = waiting.filter((w) => w.blueprint === data.id);
    if (here.length) {
      const first = here[0]!;
      return (
        <div className={sheet}>
          <div>
            <p className={kicker}>{here.length === 1 ? "A change waits for you" : `${here.length} changes wait for you`}</p>
            <p>{first.reason}</p>
          </div>
          <div>
            <Button size="lg" className="max-sm:w-full" onClick={() => go(`/b/${first.blueprint}?p=${first.id}`)}>
              Review
            </Button>
          </div>
        </div>
      );
    }
    if (s.newer === undefined) return null;
    return (
      <div className={sheet}>
        <p className={kicker}>{`Version ${s.newer} came in while you read this one`}</p>
        <div>
          <Button size="lg" variant="outline" className="max-sm:w-full" onClick={() => reread()}>
            Read it
          </Button>
        </div>
      </div>
    );
  }
  const p = front.proposal;
  const at = waiting.findIndex((w) => w.id === p.id);
  const next = at >= 0 && waiting.length > 1 ? nextOf(waiting, waiting, p.id) : undefined;
  const fresh = p.base === 0 && p.status === "pending" && p.kind !== "constraint";
  const conflict = front.conflict && !fresh;
  const showing = front.since && !s.whole ? front.since : front.diff;
  const { added, removed } = tally(showing);
  const said = front.notes.filter((n) => n.kind === "comment" || n.kind === "reply" || (n.kind === "revised" && n.revision > 1));
  const ask = (kind: Asking["kind"]) => patch({ asking: { kind, text: "" }, failed: undefined });
  const stale = !!s.revised;
  const buttons =
    p.status === "pending"
      ? [
          <Button key="a" size="lg" disabled={busy || conflict || stale} className="max-sm:flex-1" onClick={() => void acknowledge(p)}>
            {busy ? "Acknowledging" : "Acknowledge"}
          </Button>,
          <Button key="c" size="lg" variant="outline" disabled={busy || stale} className="max-sm:flex-1" onClick={() => ask("comment")}>
            Send back
          </Button>,
          <Button key="r" size="lg" variant="outline" disabled={busy || stale} className="max-sm:flex-1" onClick={() => ask("reject")}>
            Reject
          </Button>,
        ]
      : p.edit && p.status === "applied"
        ? [
            <Button key="a" size="lg" disabled={busy || stale} className="max-sm:flex-1" onClick={() => void acknowledge(p)}>
              {busy ? "Saying so" : "Looks good"}
            </Button>,
            <Button key="c" size="lg" variant="outline" disabled={busy || stale} className="max-sm:flex-1" onClick={() => ask("comment")}>
              Send back
            </Button>,
          ]
        : [];
  return (
    <div className={sheet}>
      <div>
        <p className={kicker}>{whatOf(p)}</p>
        <p className="font-medium">{p.reason}</p>
        <p className="mt-0.5 text-meta text-muted-foreground">
          {`${p.by} · `}
          <Time at={p.updated} />
          {p.revision > 1 ? ` · revision ${p.revision}` : ""}
          {` · ${changeWords(added, removed)}`}
          {waiting.length > 1 && at >= 0 ? ` · ${at + 1} of ${waiting.length} waiting` : ""}
        </p>
        {front.since && (
          <p className="mt-1.5 text-sm">
            {s.whole ? "The whole change. " : `New since you last looked, at revision ${front.seen}: only what changed since. `}
            <button type="button" className="underline underline-offset-2" onClick={() => patch({ whole: !s.whole })}>
              {s.whole ? "Only what's new" : "The whole change"}
            </button>
          </p>
        )}
        {!front.since && p.edit && front.seen > 0 && front.seen < p.revision && <p className="mt-1.5 text-sm">{`Revision ${p.revision}: only what it changed since you sent it back.`}</p>}
        {conflict && <p className="mt-1.5 text-sm text-destructive">{`Written against version ${p.base}, and a newer version changed the same lines. Send it back for a rewrite.`}</p>}
        {said.slice(-3).map((n, i) => (
          <p key={i} className="mt-1.5 text-muted-foreground">
            <span className="font-medium text-foreground">{n.who === "owner" ? "You" : n.by}</span>
            {`: ${n.kind === "revised" ? `revised: ${n.text ?? ""}` : (n.text ?? "")}`}
          </p>
        ))}
        {stale && (
          <p className="mt-1.5 text-sm">
            {"It changed while you read it. "}
            <button type="button" className="underline underline-offset-2" onClick={() => patch({ front: s.revised, revised: undefined, whole: false, failed: undefined })}>
              Show it
            </button>
          </p>
        )}
        {failed && <p className="mt-1.5 text-sm text-destructive">{failed}</p>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {field ? <AskForm p={p} field={field} busy={busy} /> : buttons.length > 0 && <div className="flex flex-wrap gap-2 max-sm:w-full">{buttons}</div>}
        {!field && (
          <div className="flex flex-wrap gap-1">
            {hunks > 1 && (
              <Button variant="ghost" size="lg" className="text-muted-foreground" onClick={nextHunk}>
                Next part
              </Button>
            )}
            {next && (
              <Button variant="ghost" size="lg" className="text-muted-foreground" onClick={() => open(next)}>
                Next change
              </Button>
            )}
            <Button asChild variant="ghost" size="lg" className="text-muted-foreground">
              <Link to={`/b/${data.id}`}>Read it whole</Link>
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

/** A constraint made, changed or removed by you, at once; then the blueprint read again. */
async function saveRule(id: string, r: { id?: number; text?: string; remove?: boolean }) {
  patch({ busy: true, failed: undefined });
  try {
    await post("/constraints", { blueprint: id, ...(r.id !== undefined && { id: r.id }), ...(r.remove ? { remove: true } : { text: r.text }) });
    setShown(await blueprintShown(id));
  } catch (e) {
    patch({ busy: false, failed: errorText(e) });
  }
}

function RuleForm({ s }: { s: BlueprintShown }) {
  const rule = s.rule!;
  const ready = !s.busy && !!rule.text.trim();
  const label = "One hard rule, in a line. Only you make one.";
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) void saveRule(s.page.id, { id: rule.id, text: rule.text.trim() });
      }}
    >
      <Textarea
        autoFocus
        aria-label={label}
        placeholder={label}
        rows={2}
        maxLength={500}
        value={rule.text}
        onChange={(e) => patch({ rule: { ...rule, text: e.target.value.replace(/\n/g, " ") } })}
        onKeyDown={(e) => {
          if (e.key === "Escape") patch({ rule: undefined, failed: undefined });
          if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }
        }}
      />
      {s.failed && <p className="text-sm text-destructive">{s.failed}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!ready} className="max-sm:flex-1">
          {s.busy ? "Saving" : rule.id === undefined ? "Add" : "Save"}
        </Button>
        {rule.id !== undefined && (
          <Button type="button" variant="destructive" disabled={s.busy} className="max-sm:flex-1" onClick={() => void saveRule(s.page.id, { id: rule.id, remove: true })}>
            Remove
          </Button>
        )}
        <Button type="button" variant="outline" className="max-sm:flex-1" onClick={() => patch({ rule: undefined, failed: undefined })}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** A blueprint's constraints, over its text: its hard rules, which only you make, change or remove. */
function Constraints({ s }: { s: BlueprintShown }) {
  const { page, rule } = s;
  return (
    <section className="mb-7" aria-label="Constraints">
      <h2 className="mb-1.5 text-meta font-medium text-muted-foreground">Constraints</h2>
      <ul className="space-y-2">
        {page.constraints.map((c) =>
          rule?.id === c.id ? (
            <li key={c.id}>
              <RuleForm s={s} />
            </li>
          ) : (
            <li key={c.id} className="flex items-start justify-between gap-3 border-l-2 border-brand/60 pl-3">
              <span className="text-message">{inline(c.text)}</span>
              {!rule && (
                <Button variant="ghost" size="sm" className="-my-0.5 text-muted-foreground" onClick={() => patch({ rule: { id: c.id, text: c.text }, failed: undefined })}>
                  Change
                </Button>
              )}
            </li>
          ),
        )}
        {rule && rule.id === undefined && (
          <li>
            <RuleForm s={s} />
          </li>
        )}
      </ul>
      {!rule && (
        <Button variant="ghost" size="sm" className="mt-1 -ml-2.5 text-muted-foreground" onClick={() => patch({ rule: { text: "" }, failed: undefined })}>
          Add a constraint
        </Button>
      )}
    </section>
  );
}

function BlueprintScreen({ s }: { s: BlueprintShown }) {
  const { page: data, front } = s;
  const hunks = useRef<HTMLElement[]>([]);
  const hunkAt = useRef(-1);
  const showing = front && (front.since && !s.whole ? front.since : front.diff);
  useEffect(() => void (hunkAt.current = -1), [front?.proposal.id, showing]);
  const nextHunk = () => {
    if (!hunks.current.length) return;
    hunkAt.current = (hunkAt.current + 1) % hunks.current.length;
    hunks.current[hunkAt.current]!.scrollIntoView({ block: "center" });
  };
  const title = data.blueprint?.title ?? (front?.proposal.kind !== "constraint" ? front?.proposal.text.match(/^#\s+(.+)$/m)?.[1] : undefined) ?? data.id;
  const returned = data.open.filter((v) => v.proposal.status === "returned" && v !== front);
  const historyLink = data.blueprint && (
    <Button asChild variant="ghost" size="icon" className="text-muted-foreground">
      <Link to={`/b/${data.id}/history`} aria-label="History" title="History">
        <History />
      </Link>
    </Button>
  );
  const ruled = data.constraints.length > 0 || !!s.rule;
  return (
    <Screen header={<Header title={title} back="/" extra={historyLink} />} foot={<ReviewBar s={s} hunks={showing?.match(/^@@ /gm)?.length ?? 0} nextHunk={nextHunk} />}>
      {front ? (
        <DiffView unified={showing!} hunks={hunks} />
      ) : (
        <>
          {ruled && <Constraints s={s} />}
          {data.removed ? <Quiet>Removed. Its versions stay in its history.</Quiet> : render(data.text ?? "")}
          <Colophon>
            {data.removed ? "Removed " : `${kindLine(data.blueprint?.kind)} Version ${data.blueprint?.version ?? 0}, `}
            {data.blueprint && <Time at={data.blueprint.updated} />}
            {returned.length > 0 && ` · ${returned.length === 1 ? "1 change went" : `${returned.length} changes went`} back with your comment`}
            {!!data.reviews && " · "}
            {!!data.reviews && (
              <Link to="/r" className="underline underline-offset-2">
                {data.reviews === 1 ? "1 review judged against it" : `${data.reviews} reviews judged against it`}
              </Link>
            )}
            {!ruled && data.blueprint?.kind === "spec" && !data.removed && (
              <>
                {" · "}
                <button type="button" className="underline underline-offset-2" onClick={() => patch({ rule: { text: "" }, failed: undefined })}>
                  Add a constraint
                </button>
              </>
            )}
          </Colophon>
        </>
      )}
    </Screen>
  );
}

// History and versions.

/** You remove a blueprint: it leaves the list at once, and its versions stay. */
async function removeBlueprint(id: string) {
  patchHistory({ busy: true, failed: undefined });
  try {
    await post(`/blueprints/${id}/remove`, {});
    go("/", true);
  } catch (e) {
    patchHistory({ busy: false, failed: errorText(e) });
  }
}

function HistoryScreen({ s }: { s: HistoryShown }) {
  const { id, page: data, closed } = s;
  const title = data.blueprint?.title ?? id;
  const notTaken = closed.filter((p) => p.status === "rejected" || p.status === "withdrawn");
  return (
    <Screen header={<Header title={title} back={`/b/${id}`} />}>
      <Section title="Versions">
        {data.history.map((v) => (
          <Row
            key={v.version}
            to={`/b/${id}/v/${v.version}`}
            title={v.removed ? `Version ${v.version}: removed` : `Version ${v.version}`}
            line={v.reason || undefined}
            meta={
              <>
                {v.by ? `${v.by} · ` : ""}
                <Time at={v.at} />
              </>
            }
          />
        ))}
      </Section>
      {notTaken.length > 0 && (
        <Section title="Not taken" quiet>
          {notTaken.map((p) => (
            <Row
              key={p.id}
              to={`/b/${id}?p=${p.id}`}
              line={p.reason}
              meta={
                <>
                  {`${p.by} · ${p.status === "rejected" ? "rejected" : "withdrawn"} `}
                  <Time at={p.decided ?? p.updated} />
                </>
              }
            />
          ))}
        </Section>
      )}
      {data.blueprint && !data.removed && (
        <div className="mt-2">
          {s.removing ? (
            <div className="flex flex-col gap-2.5 rounded-surface border p-3.5">
              <p>{`Remove ${title}? It leaves your list, and its versions stay here.`}</p>
              {s.failed && <p className="text-sm text-destructive">{s.failed}</p>}
              <div className="flex flex-wrap gap-2">
                <Button variant="destructive" disabled={s.busy} className="max-sm:flex-1" onClick={() => void removeBlueprint(id)}>
                  {s.busy ? "Removing" : "Remove"}
                </Button>
                <Button variant="outline" className="max-sm:flex-1" onClick={() => patchHistory({ removing: false, failed: undefined })}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="ghost" className="-ml-2.5 text-muted-foreground" onClick={() => patchHistory({ removing: true, failed: undefined })}>
              Remove this blueprint
            </Button>
          )}
        </div>
      )}
    </Screen>
  );
}

function VersionScreen({ s }: { s: Extract<Shown, { name: "version" }> }) {
  const { id, version, page: data } = s;
  const meta = data.history.find((v) => v.version === version);
  return (
    <Screen header={<Header title={`${data.blueprint?.title ?? id}, version ${version}`} back={`/b/${id}/history`} />}>
      {meta && (
        <Colophon top>
          {meta.reason ?? ""}
          {meta.by ? ` · ${meta.by} · ` : " · "}
          <Time at={meta.at} />
          {meta.proposal ? " · " : ""}
          {meta.proposal ? (
            <Link to={`/b/${id}?p=${meta.proposal}`} className="underline underline-offset-2">
              its conversation
            </Link>
          ) : (
            ""
          )}
        </Colophon>
      )}
      <DiffView unified={unified(data.previous ?? "", data.text ?? "")} />
    </Screen>
  );
}

// Start.

/** The file's state: `head` moves with every change in it (mcp.ts). */
type Live = { head: number };

function App() {
  const [s, set] = useState<Shown>();
  shown = s;
  setShown = (next) => {
    shown = next;
    set(next);
  };
  const seq = useRef(0);
  useEffect(() => {
    async function show() {
      const n = ++seq.current;
      const route = routeOf(location);
      let next: Shown;
      try {
        next = await load(route);
      } catch (e) {
        next = { name: "problem", text: errorText(e), ...(route.name !== "list" && { back: "/" }) };
      }
      if (n === seq.current) setShown(next);
    }
    onNavigate(() => void show());
    reread = () => void show();
    void show();
    const pop = () => void show();
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);
  // Live: each change in the file moves its head, and the page reads in what changed.
  const [transport] = useState(() => cloudTransport<Live>(liveWorker()));
  const { state } = useStatewire<Live | undefined>({ transport });
  const head = state?.head;
  const heard = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (head === undefined) return;
    const was = heard.current;
    heard.current = head;
    if (was !== undefined && head !== was) void refresh();
  }, [head]);
  if (!s) return null;
  switch (s.name) {
    case "list":
      return <ListScreen s={s} />;
    case "blueprint":
      return <BlueprintScreen key={s.page.id} s={s} />;
    case "history":
      return <HistoryScreen s={s} />;
    case "version":
      return <VersionScreen s={s} />;
    case "reviews":
      return <ReviewsScreen data={s} />;
    case "review":
      return <ReviewScreen key={s.shown.review.id} data={s} />;
    case "problem":
      return <Problem text={s.text} back={s.back} />;
  }
}

const Problem = ({ text, back }: { text: string; back?: string }) => (
  <Screen header={<Header title="Blueprints" back={back} />}>
    <Quiet>{text}</Quiet>
  </Screen>
);

async function start() {
  const reactRoot = createRoot(document.getElementById("root")!);
  const root = { render: (node: ReactNode) => reactRoot.render(<Page>{node}</Page>) };
  reportSelection();
  try {
    setMarkSpace(await appos.markSpace());
  } catch {
    setMarkSpace(0);
  }
  let id: string | undefined;
  try {
    id = (await appos.liveFile())?.actor;
    if (!id) id = (await appos.files.open({ kind: "Blueprints" }))?.ids[0];
  } catch (e) {
    return root.render(<Problem text={`Open Blueprints from appOS. (${errorText(e)})`} />);
  }
  if (!id) return root.render(<Problem text="Open a Blueprints file from appOS's Home." />);
  try {
    setWorker(await appos.liveWorkers.open(id));
  } catch (e) {
    return root.render(<Problem text={errorText(e)} />);
  }
  root.render(<App />);
}

void start();
