// Blueprints' page: for reading. The list of blueprints (philosophies and specs), what waits for you, and the feed of
// agents' edits; one blueprint as a page of text; every change as a plain file diff. A proposal is acknowledged in
// one tap; rejecting and commenting take a line. An edit is in effect already: a comment sends it back to the agent
// that made it. Quiet: no spinners, nothing moves on its own; it reads again only when you come back to it. Everything
// is read from and written to the file's LiveWorker (backend/src/index.ts); nothing is kept here. Drawn with
// appos-ui, as nomOS and the Board are.
//
// Routes (the page's own paths, so a shell can open one: appos:navigate):
//   /                    what waits for you, the newest edits, the blueprints
//   /b/<id>              a blueprint, read whole; ?p=<n> puts that change in front, as its diff
//   /b/<id>/history      its versions (who made each, why, when) and what wasn't taken
//   /b/<id>/v/<n>        version n, as its diff from the one before
//   /r                   hunch reviews: trust per principle, the philosophy edits waiting, the reviews (reviews.tsx)
//   /r/<n>               one review: its hunches, your agree or disagree on each, and the hunches it missed
import "./styles.css";
import { appos } from "appos-client";
import { Button, Textarea } from "appos-ui";
import { History } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { unified } from "../backend/src/diff";
import type { ReviewSummary } from "../backend/src/reviews";
import type { Blueprint, Note, Proposal, VersionMeta } from "../backend/src/store";
import { DiffView, tally } from "./diffview";
import { render } from "./markdown";
import { call, Colophon, errorText, Header, Link, onNavigate, Page, post, Quiet, reportSelection, Row, Screen, Section, setMarkSpace, setWorker, Tag, Time } from "./page";
import { loadReview, loadReviews, ReviewRow, ReviewScreen, ReviewsScreen, type ReviewData, type ReviewsData } from "./reviews";

type Listed = Omit<Blueprint, "text"> & { pending: number; returned: number; reads: number; summary: string };
type Summary = Omit<Proposal, "text"> & { title: string };
type View = { proposal: Proposal; notes: Note[]; conflict: boolean; diff: string };
type Page = { blueprint: (Omit<Blueprint, "text" | "garden"> & { text?: undefined }) | null; id: string; version?: number; text?: string; previous?: string; open: View[]; history: VersionMeta[]; reviews?: number };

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
/** A blueprint, the change in front, and the review bar: its field, an action on its way (its button shows it, nothing spins), what that action said went wrong. */
type BlueprintShown = { name: "blueprint"; page: Page; front?: View; asking?: Asking; busy?: boolean; failed?: string };
/** What a route shows, read whole before it replaces what's on screen. */
type Shown =
  | { name: "list"; blueprints: Listed[]; waiting: Summary[]; edits: Summary[]; reviews: ReviewSummary[] }
  | BlueprintShown
  | { name: "history"; id: string; page: Page; closed: Summary[] }
  | { name: "version"; id: string; version: number; page: Page }
  | ({ name: "reviews" } & ReviewsData)
  | ({ name: "review" } & ReviewData)
  | { name: "problem"; text: string; back?: string };

async function blueprintShown(id: string, focus?: number): Promise<BlueprintShown> {
  const page = await call<Page>(`/blueprints/${id}`);
  // The change asked for: an open one, or any other (an edit in the feed, one from its history).
  let front = page.open.find((v) => v.proposal.id === focus);
  if (focus !== undefined && !front) {
    const v = await call<View>(`/proposals/${focus}`);
    if (v.proposal.blueprint === id) front = v;
  }
  return { name: "blueprint", page, ...(front && { front }) };
}

async function load(route: Route): Promise<Shown> {
  switch (route.name) {
    case "list": {
      const [list, { reviews }] = await Promise.all([call<{ blueprints: Listed[]; waiting: Summary[]; edits: Summary[] }>("/blueprints"), call<{ reviews: ReviewSummary[] }>("/reviews")]);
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
/** The blueprint on screen, changed by `patch` (the review bar's field, an action, its failure). */
function patch(p: Partial<BlueprintShown>) {
  if (shown?.name === "blueprint") setShown({ ...shown, ...p });
}

// The list.

function ListScreen({ s }: { s: Extract<Shown, { name: "list" }> }) {
  const { blueprints, waiting, edits, reviews } = s;
  const unjudged = reviews.filter((r) => r.waiting);
  const titles = new Map(blueprints.map((b) => [b.id, b.title]));
  const pending = waiting.filter((p) => p.status === "pending");
  const returned = waiting.filter((p) => p.status === "returned");
  const applied = edits.filter((p) => p.status === "applied");
  const change = (p: Summary, meta?: string) => (
    <Row
      key={p.id}
      to={`/b/${p.blueprint}?p=${p.id}`}
      title={
        <>
          {titles.get(p.blueprint) ?? p.title}
          {p.base === 0 && p.status === "pending" && <Tag>new</Tag>}
        </>
      }
      line={p.reason}
      meta={
        <>
          {`${p.by} · `}
          <Time at={p.updated} />
          {meta ?? (p.revision > 1 ? " · revised" : "")}
        </>
      }
    />
  );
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
                {b.pending > 0 && <Tag>{b.pending === 1 ? "1 change" : `${b.pending} changes`}</Tag>}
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
      {pending.length > 0 && <Section title="Waiting for you">{pending.map((p) => change(p, p.kind === "spec" ? " · a constraint" : undefined))}</Section>}
      {applied.length > 0 && <Section title="Changes">{applied.slice(0, 12).map((p) => change(p, ` · version ${p.version}`))}</Section>}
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
      {returned.length > 0 && (
        <Section title="Sent back with your comment" quiet>
          {returned.map((p) => change(p, ` · waits for ${p.by}`))}
        </Section>
      )}
    </Screen>
  );
}

// A blueprint, and a change in front.

const kindLine = (kind: "philosophy" | "spec" | undefined) => (kind === "philosophy" ? "A philosophy: only you change it." : "A spec: agents edit it, and you see each change.");
const changeWords = (added: number, removed: number) => [added && `${added} line${added === 1 ? "" : "s"} added`, removed && `${removed} removed`].filter(Boolean).join(", ") || "no line changes";

function focusOn(id: number) {
  if (shown?.name !== "blueprint") return;
  history.replaceState(null, "", `${location.pathname}?p=${id}`);
  const v = shown.page.open.find((x) => x.proposal.id === id);
  window.scrollTo(0, 0);
  patch({ ...(v && { front: v }), asking: undefined, failed: undefined });
}

/** An action, then the blueprint read again. */
async function act(p: Proposal, path: string, body: unknown) {
  if (shown?.name !== "blueprint") return;
  const id = shown.page.id;
  patch({ busy: true, failed: undefined });
  try {
    await post(`/proposals/${p.id}/${path}`, body);
    // A decision on a proposal: the blueprint as it is now. A comment: that change, with your comment.
    const stay = path === "comment";
    if (!stay) history.replaceState(null, "", location.pathname);
    setShown(await blueprintShown(id, stay ? p.id : undefined));
    window.scrollTo(0, 0);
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
          {field.kind === "comment" ? "Send back" : "Reject"}
        </Button>
        <Button type="button" size="lg" variant="outline" className="max-sm:flex-1" onClick={() => patch({ asking: undefined })}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function ReviewBar({ s, hunks, nextHunk }: { s: BlueprintShown; hunks: number; nextHunk: () => void }) {
  const { page: data, front, asking: field, busy, failed } = s;
  const pending = data.open.filter((v) => v.proposal.status === "pending").sort((a, b) => a.proposal.id - b.proposal.id);
  const sheet = "mx-auto flex max-w-2xl flex-col gap-2.5 px-gutter py-3";
  const kicker = "text-meta font-medium text-muted-foreground";
  if (!front) {
    // Reading it whole: what waits for you is one tap away.
    if (!pending.length) return null;
    const first = pending[0]!.proposal;
    return (
      <div className={sheet}>
        <div>
          <p className={kicker}>{pending.length === 1 ? "A change waits for you" : `${pending.length} changes wait for you`}</p>
          <p>{first.reason}</p>
        </div>
        <div>
          <Button size="lg" className="max-sm:w-full" onClick={() => focusOn(first.id)}>
            Review
          </Button>
        </div>
      </div>
    );
  }
  const p = front.proposal;
  const at = pending.findIndex((v) => v.proposal.id === p.id);
  const fresh = p.base === 0 && p.status === "pending";
  const edit = p.version !== undefined && (p.status === "applied" || p.status === "returned");
  const conflict = front.conflict && !fresh;
  const { added, removed } = tally(front.diff);
  const said = front.notes.filter((n) => n.kind === "comment" || n.kind === "reply" || (n.kind === "revised" && n.revision > 1));
  const ask = (kind: Asking["kind"]) => patch({ asking: { kind, text: "" }, failed: undefined });
  const buttons =
    p.status === "pending"
      ? [
          <Button key="a" size="lg" disabled={busy || conflict} className="max-sm:flex-1" onClick={() => void acknowledge(p)}>
            {busy ? "Acknowledging" : "Acknowledge"}
          </Button>,
          <Button key="c" size="lg" variant="outline" disabled={busy} className="max-sm:flex-1" onClick={() => ask("comment")}>
            Comment
          </Button>,
          <Button key="r" size="lg" variant="outline" disabled={busy} className="max-sm:flex-1" onClick={() => ask("reject")}>
            Reject
          </Button>,
        ]
      : edit
        ? [
            <Button key="c" size="lg" variant="outline" disabled={busy} className="max-sm:flex-1" onClick={() => ask("comment")}>
              Comment
            </Button>,
          ]
        : [];
  const what = edit
    ? p.status === "returned"
      ? `Edit, version ${p.version}, back with ${p.by} for your comment`
      : `Edit, version ${p.version}, in effect`
    : p.status === "pending"
      ? p.kind === "philosophy"
        ? fresh
          ? "New philosophy: waits for you"
          : "Philosophy change: waits for you"
        : "Constraint change: waits for you"
      : p.status === "returned"
        ? `Proposal, back with ${p.by} for your comment`
        : `Proposal, ${p.status}`;
  return (
    <div className={sheet}>
      <div>
        <p className={kicker}>{what}</p>
        <p className="font-medium">{p.reason}</p>
        <p className="mt-0.5 text-meta text-muted-foreground">
          {`${p.by} · `}
          <Time at={p.updated} />
          {p.revision > 1 ? ` · revision ${p.revision}` : ""}
          {` · ${changeWords(added, removed)}`}
          {pending.length > 1 && at >= 0 ? ` · ${at + 1} of ${pending.length}` : ""}
        </p>
        {conflict && <p className="mt-1.5 text-sm text-destructive">{`Written against version ${p.base}, and a newer version changed the same lines. Comment to send it back for a rewrite.`}</p>}
        {said.slice(-3).map((n, i) => (
          <p key={i} className="mt-1.5 text-muted-foreground">
            <span className="font-medium text-foreground">{n.who === "owner" ? "You" : n.by}</span>
            {`: ${n.kind === "revised" ? `revised: ${n.text ?? ""}` : (n.text ?? "")}`}
          </p>
        ))}
        {failed && <p className="mt-1.5 text-sm text-destructive">{failed}</p>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {field ? <AskForm p={p} field={field} busy={busy} /> : buttons.length > 0 && <div className="flex flex-wrap gap-2 max-sm:w-full">{buttons}</div>}
        {!field && (
          <div className="flex flex-wrap gap-1">
            {hunks > 1 && (
              <Button variant="ghost" size="lg" className="text-muted-foreground" onClick={nextHunk}>
                Next change
              </Button>
            )}
            {pending.length > 1 && at >= 0 && (
              <Button variant="ghost" size="lg" className="text-muted-foreground" onClick={() => focusOn(pending[(at + 1) % pending.length]!.proposal.id)}>
                Next proposal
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

function BlueprintScreen({ s }: { s: BlueprintShown }) {
  const { page: data, front } = s;
  const hunks = useRef<HTMLElement[]>([]);
  const hunkAt = useRef(-1);
  useEffect(() => void (hunkAt.current = -1), [front?.proposal.id, front?.diff]);
  const nextHunk = () => {
    if (!hunks.current.length) return;
    hunkAt.current = (hunkAt.current + 1) % hunks.current.length;
    hunks.current[hunkAt.current]!.scrollIntoView({ block: "center" });
  };
  const title = data.blueprint?.title ?? front?.proposal.text.match(/^#\s+(.+)$/m)?.[1] ?? data.id;
  const returned = data.open.filter((v) => v.proposal.status === "returned" && v !== front);
  const historyLink = data.blueprint && (
    <Button asChild variant="ghost" size="icon" className="text-muted-foreground">
      <Link to={`/b/${data.id}/history`} aria-label="History" title="History">
        <History />
      </Link>
    </Button>
  );
  return (
    <Screen header={<Header title={title} back="/" extra={historyLink} />} foot={<ReviewBar s={s} hunks={front?.diff.match(/^@@ /gm)?.length ?? 0} nextHunk={nextHunk} />}>
      {front ? (
        <DiffView unified={front.diff} hunks={hunks} />
      ) : (
        <>
          {render(data.text ?? "")}
          <Colophon>
            {`${kindLine(data.blueprint?.kind)} Version ${data.blueprint?.version ?? 0}, `}
            {data.blueprint && <Time at={data.blueprint.updated} />}
            {returned.length > 0 && ` · ${returned.length === 1 ? "1 change went" : `${returned.length} changes went`} back with your comment`}
            {!!data.reviews && " · "}
            {!!data.reviews && (
              <Link to="/r" className="underline underline-offset-2">
                {data.reviews === 1 ? "1 review judged against it" : `${data.reviews} reviews judged against it`}
              </Link>
            )}
          </Colophon>
        </>
      )}
    </Screen>
  );
}

// History and versions.

function HistoryScreen({ s }: { s: Extract<Shown, { name: "history" }> }) {
  const { id, page: data, closed } = s;
  const notTaken = closed.filter((p) => p.status === "rejected" || p.status === "withdrawn");
  return (
    <Screen header={<Header title={data.blueprint?.title ?? id} back={`/b/${id}`} />}>
      <Section title="Versions">
        {data.history.map((v) => (
          <Row
            key={v.version}
            to={`/b/${id}/v/${v.version}`}
            title={`Version ${v.version}`}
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
    void show();
    const pop = () => void show();
    // What came while you were away shows when you come back, never under your eyes.
    const back = () => {
      if (document.visibilityState !== "visible") return;
      if (shown?.name === "blueprint" && (shown.busy || shown.asking)) return;
      void show();
    };
    window.addEventListener("popstate", pop);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("popstate", pop);
      document.removeEventListener("visibilitychange", back);
    };
  }, []);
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
