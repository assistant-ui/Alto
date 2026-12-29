// Blueprints' page: for reading, and for going through what agents changed, one change at a time. The list of
// blueprints (philosophies and specs), and what waits for you first: proposals to decide, and edits to look at. One
// blueprint as a page of text, under its constraints; every change as a plain file diff, and a revision as only what
// changed since you last looked at it. An edit is in effect already: it looks good, or goes back with your comment to
// the agent that made it. A proposal is acknowledged in one tap (a removal asks first); rejecting and sending back take
// a line. Only the owner gets these decisions; an editor or viewer reads. Each decision moves on to the next change
// that waits. The page reads again as the file changes (its Statewire state, mcp.ts), without moving what you're
// reading; nothing spins, and a line under the header says when the file can't be reached. Everything is read from and
// written to the file's LiveWorker (backend/src/index.ts); nothing is kept here. Drawn with alto-ui, as nomOS and the
// Board are.
//
// Routes (the page's own paths, so a shell can open one: alto:navigate):
//   /                    what waits for you, the blueprints, the reviews, what went back to its author, the removed
//   /b/<id>              a blueprint, read whole; ?p=<n> puts that change in front, as its diff
//   /b/<id>/history      its versions (who made each, why, when), what wasn't taken, and removing or restoring it
//   /b/<id>/v/<n>        version n, as its diff from the one before
//   /r                   hunch reviews: trust per principle, the philosophy edits waiting, the reviews (reviews.tsx)
//   /r/<n>               one review: its hunches, your agree or disagree on each, and the hunches it missed
import "./styles.css";
import { alto } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { AppName } from "alto-ui/app-name";
import { Button, confirm, Textarea } from "alto-ui";
import { History } from "lucide-react";
import { DiffRows, LineCounts, lineDiff, patchLines, tally, type DiffLine } from "alto-ui/diff";
import { errorText } from "alto-ui/error-text";
import { ownKept, type Own } from "alto-ui/own-kept";
import { Offline } from "alto-ui/live";
import { commitFirst, composing, escapes } from "alto-ui/keys";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { useStatewire } from "statewire";
import type { Proposal } from "../backend/src/store";
import { inline, render } from "./markdown";
import { call, Colophon, go, Header, isOwner, keepPlace, Link, liveWorker, onNavigate, Page, plural, post, Quiet, reportSelection, Row, Screen, Section, setMarkSpace, setWorker, Status, Tag, Time } from "./page";
import { ReviewRow, ReviewScreen, ReviewsScreen } from "./reviews";
import { blueprintShown, liveRead, load, routeOf, type Asking, type BlueprintShown, type HistoryShown, type Listed, type Shown, type Summary, type View } from "./routes";


let shown: Shown | undefined;
let setShown: (s: Shown) => void = () => {};
/** Reads the route on screen again, as a navigation does. */
let reread: () => void = () => {};
/** The blueprint on screen, changed by `patch` (the review bar's field, a constraint, an action, its failure). */
function patch(p: Partial<BlueprintShown>) {
  if (shown?.name !== "blueprint") return caughtUp();
  // What's typed to send back or reject with is kept until it's sent or cancelled: Alto may put the tab to sleep.
  if ("asking" in p && shown.front) own.keep(askKey(shown.front.proposal.id), p.asking?.text.trim() ? p.asking : undefined);
  setShown({ ...shown, ...p });
  caughtUp();
}

/** The file open here, and the person's own (alto-ui/own-kept), for what's kept of a reply, by proposal. */
let fileId = "";
let own!: Own;
const askKey = (proposal: number) => `blueprints:ask:${fileId}:${proposal}`;

/** `s` with the reply kept for its change in front, when it still takes one: what was typed before the tab slept. */
function withKept(s: Shown): Shown {
  if (s.name !== "blueprint" || !s.front || s.asking) return s;
  const p = s.front.proposal;
  const asking = own.kept<Asking>(askKey(p.id));
  const open = p.status === "pending" || (p.edit && p.status === "applied" && asking?.kind === "comment");
  return asking && open ? { ...s, asking } : s;
}
function patchHistory(p: Partial<HistoryShown>) {
  if (shown?.name === "history") setShown({ ...shown, ...p });
  caughtUp();
}

/**
 * What changed in the file while it is on screen, read in without moving what you're reading: rows that came in above
 * keep the one you're on in place (keepPlace). Nothing is read in while you write or an action is on its way. One read
 * at a time: a change heard during one reads once more after it, so an older answer never has the last word. Heard
 * before the first screen is up: read once it is (missed).
 */
let reading = false;
let again = false;
let missed = false;
/** A change heard while the screen held still (held): read once it doesn't, before the next decision is made on it. */
let held = false;
const holding = (s: Shown) => s.name === "problem" || (s.name === "blueprint" && !!(s.busy || s.asking || s.rule)) || (s.name === "history" && !!(s.busy || s.removing));
function caughtUp() {
  if (held && shown && !holding(shown)) {
    held = false;
    void refresh();
  }
}
async function refresh() {
  if (reading) {
    again = true;
    return;
  }
  reading = true;
  try {
    do {
      again = false;
      await readIn();
    } while (again);
  } finally {
    reading = false;
  }
}
async function readIn() {
  const s = shown;
  if (!s) {
    missed = true;
    return;
  }
  if (holding(s)) {
    held = s.name !== "problem";
    return;
  }
  let next: Shown;
  try {
    next = await liveRead(s, routeOf(location));
  } catch {
    // Quiet: the next change reads again.
    return;
  }
  if (shown !== s) return;
  keepPlace(() => setShown(next));
}


// What a change is, in words.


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
    if (p.status === "returned") return `Edit, version ${p.version}: sent back to ${p.by} with your comment`;
    if (p.status === "acknowledged") return `Edit, version ${p.version}: you said it looks good`;
    return `Edit, version ${p.version}, ${p.status}`;
  }
  if (p.status === "returned") return `Proposal: sent back to ${p.by} with your comment`;
  if (p.status !== "pending") return `Proposal, ${p.status}`;
  if (p.kind === "constraint") return p.target === undefined ? "New constraint: waits for you" : p.text ? "Constraint change: waits for you" : "Constraint removal: waits for you";
  if (!p.text) return "Removal: waits for you";
  if (p.base === 0) return "New philosophy: waits for you";
  return "Philosophy change: waits for you";
}

// The list.

function ListScreen({ s }: { s: Extract<Shown, { name: "list" }> }) {
  const { blueprints, waiting, back, removed, reviews } = s;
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
    <Screen header={<Header title={<AppName />} />}>
      {waiting.length > 0 && <Section title="Waiting for you">{waiting.map((p) => change(p, `${p.edit ? ` · version ${p.version}` : ""}${p.revision > 1 ? " · revised" : ""}`))}</Section>}
      {group("Philosophy", blueprints.filter((b) => b.kind === "philosophy"))}
      {group("Specs", blueprints.filter((b) => b.kind === "spec"))}
      {!blueprints.length && !removed.length && <Quiet>No blueprints yet. Agents write specs and propose philosophies here.</Quiet>}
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
      {removed.length > 0 && (
        <Section title="Removed" quiet>
          {removed.map((b) => (
            <Row
              key={b.id}
              to={`/b/${b.id}/history`}
              title={b.title}
              meta={
                <>
                  {`Removed in version ${b.version} · `}
                  <Time at={b.updated} />
                </>
              }
            />
          ))}
        </Section>
      )}
    </Screen>
  );
}

// A blueprint, and a change in front.

const kindLine = (kind: "philosophy" | "spec" | undefined) => (kind === "philosophy" ? "A philosophy: only you change it." : "A spec: agents edit it, and you look at each change.");

/** The change that waits after `id` in the order you go through them (`was`), as `now` has them; else the first. */
function nextOf(was: Summary[], now: Summary[], id: number): Summary | undefined {
  const at = was.findIndex((w) => w.id === id);
  return (at < 0 ? [] : was.slice(at + 1)).map((w) => now.find((x) => x.id === w.id)).find(Boolean) ?? now.find((w) => w.id !== id);
}
const open = (p: Pick<Summary, "blueprint" | "id">) => go(`/b/${p.blueprint}?p=${p.id}`, true);

/** A decision on the change in front, then the next change that waits for you (or the list, once nothing does). */
async function act(p: Proposal, path: string, body: unknown) {
  if (shown?.name !== "blueprint") return;
  const was = shown.waiting;
  const id = shown.page.id;
  /** Still on this change: gone elsewhere meanwhile (Back, another change), its answer moves and replaces nothing. */
  const here = () => shown?.name === "blueprint" && shown.page.id === id && shown.front?.proposal.id === p.id;
  patch({ busy: true, failed: undefined });
  try {
    await post(`/proposals/${p.id}/${path}`, body);
    own.keep(askKey(p.id), undefined);
    // Decided: it moves on even when reading what waits now fails (then, by what waited before), so it's never sent twice.
    const waiting = await call<{ waiting: Summary[] }>("/blueprints").then(
      (r) => r.waiting,
      () => was.filter((w) => w.id !== p.id),
    );
    if (!here()) return;
    const next = nextOf(was, waiting, p.id);
    if (next) open(next);
    else go("/", true);
  } catch (e) {
    if (!here()) return;
    const failed = errorText(e);
    // It may have changed meanwhile (revised, decided elsewhere): read it again, keep the words typed.
    const asking = shown?.name === "blueprint" ? shown.asking : undefined;
    try {
      const fresh = await blueprintShown(id, p.id);
      if (here()) setShown({ ...fresh, asking, failed });
    } catch {
      // The failure above says enough.
      if (here()) patch({ busy: false, failed });
    }
  }
}
/** Acknowledged as read: its revision, onto the version (a constraint's: the rule) it was shown landing on. */
const acknowledge = (p: Proposal, landing?: View["landing"]) =>
  act(p, "acknowledge", { revision: p.revision, ...(landing && (p.kind === "constraint" ? { rule: landing.currentText } : { current: landing.current })) });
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
          // Enter and Esc while an input method composes are its own.
          if (composing(e)) return;
          if (escapes(e)) patch({ asking: undefined });
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !commitFirst(e)) e.currentTarget.form?.requestSubmit();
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

/** The review bar under a blueprint; `lines`: the change in front, as its diff draws it. */
function ReviewBar({ s, lines, nextHunk }: { s: BlueprintShown; lines: readonly DiffLine[]; nextHunk: () => void }) {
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
  const { add, del } = tally(lines);
  const hunks = lines.filter((l) => l.kind === "hunk").length;
  const said = front.notes.filter((n) => n.kind === "comment" || n.kind === "reply" || (n.kind === "revised" && n.revision > 1));
  const ask = (kind: Asking["kind"]) => patch({ asking: { kind, text: "" }, failed: undefined });
  const stale = !!s.revised;
  // Acknowledging a removal removes the blueprint: it reads so, and asks first.
  const removal = p.kind !== "constraint" && !p.text;
  const title = data.blueprint?.title ?? p.blueprint;
  const buttons = !isOwner()
    ? []
    : p.status === "pending"
      ? [
          <Button
            key="a"
            size="lg"
            variant={removal ? "destructive" : "default"}
            disabled={busy || conflict || stale}
            className="max-sm:flex-1"
            onClick={async () => (!removal || (await confirm({ title: `Remove ${title}?`, text: "It leaves your list. You can restore it from its history.", action: "Remove" }))) && void acknowledge(p, front.landing)}
          >
            {busy ? (removal ? "Removing" : "Acknowledging") : removal ? "Remove" : "Acknowledge"}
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
            <Button key="a" size="lg" disabled={busy || stale} className="max-sm:flex-1" onClick={() => void acknowledge(p, front.landing)}>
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
          {" · "}
          {add || del ? <LineCounts add={add} del={del} /> : "no line changes"}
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
async function saveRule(id: string, r: { id?: number; text?: string; remove?: boolean; was?: string }) {
  patch({ busy: true, failed: undefined });
  try {
    await post("/constraints", { blueprint: id, ...(r.id !== undefined && { id: r.id, was: r.was }), ...(r.remove ? { remove: true } : { text: r.text }) });
  } catch (e) {
    const failed = errorText(e);
    // Changed meanwhile: read again, the words typed kept, now against the rule as it is (said in the failure).
    const rule = shown?.name === "blueprint" && shown.page.id === id ? shown.rule : undefined;
    try {
      const fresh = await blueprintShown(id);
      if (shown?.name !== "blueprint" || shown.page.id !== id || !rule) return;
      const now = rule.id === undefined ? undefined : fresh.page.constraints.find((c) => c.id === rule.id);
      setShown({ ...fresh, rule: rule.id !== undefined && !now ? undefined : { ...rule, ...(now && { was: now.text }) }, failed });
    } catch {
      patch({ busy: false, failed });
    }
    return;
  }
  // Saved: the form closes even when reading it back fails (a read after shows it), so it is never sent twice.
  // Gone elsewhere meanwhile (Back, another blueprint, even back here anew): that page, and any draft on it, stay.
  const here = () => shown?.name === "blueprint" && shown.page.id === id && shown.busy;
  try {
    const fresh = await blueprintShown(id);
    if (here()) setShown(fresh);
  } catch {
    if (here()) {
      patch({ busy: false, rule: undefined });
      void refresh();
    }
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
        if (ready) void saveRule(s.page.id, { id: rule.id, text: rule.text.trim(), was: rule.was });
      }}
    >
      <Textarea
        autoFocus
        aria-label={label}
        placeholder={label}
        rows={2}
        maxLength={500}
        value={rule.text}
        readOnly={s.busy}
        onChange={(e) => patch({ rule: { ...rule, text: e.target.value.replace(/\n/g, " ") } })}
        onKeyDown={(e) => {
          if (composing(e)) return;
          if (escapes(e)) patch({ rule: undefined, failed: undefined });
          if (e.key === "Enter" && !commitFirst(e)) {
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
          <Button type="button" variant="destructive" disabled={s.busy} className="max-sm:flex-1" onClick={async () => (await confirm({ title: "Remove this constraint?", text: "Agents stop following it, and it can't be brought back.", action: "Remove" })) && void saveRule(s.page.id, { id: rule.id, remove: true, was: rule.was })}>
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
  const owner = isOwner();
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
              {!rule && owner && (
                <Button variant="ghost" size="sm" className="-my-0.5 text-muted-foreground" onClick={() => patch({ rule: { id: c.id, text: c.text, was: c.text }, failed: undefined })}>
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
      {!rule && owner && (
        <Button variant="ghost" size="sm" className="mt-1 -ml-2.5 text-muted-foreground" onClick={() => patch({ rule: { text: "" }, failed: undefined })}>
          Add a constraint
        </Button>
      )}
    </section>
  );
}

function BlueprintScreen({ s }: { s: BlueprintShown }) {
  const { page: data, front } = s;
  const diff = useRef<HTMLDivElement>(null);
  const hunkAt = useRef(-1);
  const showing = front && (front.since && !s.whole ? front.since : front.diff);
  const lines = useMemo(() => patchLines(showing ?? ""), [showing]);
  useEffect(() => void (hunkAt.current = -1), [front?.proposal.id, showing]);
  // Each hunk's header in turn. DiffRows draws DIFF_ROWS rows at first: past the last hunk drawn, it draws more first.
  const nextHunk = () => {
    const drawn = () => diff.current?.querySelectorAll<HTMLElement>('[data-kind="hunk"]') ?? [];
    const more = () => diff.current?.querySelector<HTMLButtonElement>(":scope > div > button");
    let hunks = drawn();
    for (let button = more(); button && hunkAt.current + 1 >= hunks.length; button = more()) {
      flushSync(() => button!.click());
      hunks = drawn();
    }
    if (!hunks.length) return;
    hunkAt.current = (hunkAt.current + 1) % hunks.length;
    hunks[hunkAt.current]!.scrollIntoView({ block: "center" });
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
    <Screen header={<Header title={title} back="/" extra={historyLink} />} foot={<ReviewBar s={s} lines={lines} nextHunk={nextHunk} />}>
      {front ? (
        <div ref={diff} className="overflow-hidden rounded-surface border">
          <DiffRows lines={lines} />
        </div>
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
            {!ruled && data.blueprint?.kind === "spec" && !data.removed && isOwner() && (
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

/** You remove a blueprint (it leaves the list at once, and its versions stay), or restore a removed one. */
async function onBlueprint(id: string, action: "remove" | "restore", version?: number) {
  patchHistory({ busy: true, failed: undefined });
  try {
    await post(`/blueprints/${id}/${action}`, version === undefined ? {} : { version });
    go(action === "remove" ? "/" : `/b/${id}`, true);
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
      {data.blueprint && data.removed && isOwner() && (
        <div className="mt-2 flex flex-col items-start gap-2">
          <Button variant="outline" disabled={s.busy} onClick={() => void onBlueprint(id, "restore")}>
            {s.busy ? "Restoring" : "Restore"}
          </Button>
          {s.failed && <p className="text-sm text-destructive">{s.failed}</p>}
        </div>
      )}
      {data.blueprint && !data.removed && isOwner() && (
        <div className="mt-2">
          {s.removing ? (
            <div className="flex flex-col gap-2.5 rounded-surface border p-3.5">
              <p>{`Remove ${title}? It leaves your list, and you can restore it here.`}</p>
              {s.failed && <p className="text-sm text-destructive">{s.failed}</p>}
              <div className="flex flex-wrap gap-2">
                <Button variant="destructive" disabled={s.busy} className="max-sm:flex-1" onClick={() => void onBlueprint(id, "remove", data.blueprint?.version)}>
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
  const lines = useMemo(() => lineDiff(data.previous ?? "", data.text ?? ""), [data.previous, data.text]);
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
      {lines ? (
        <div className="overflow-hidden rounded-surface border">
          <DiffRows lines={lines} />
        </div>
      ) : (
        <Quiet>Too large to show as a diff.</Quiet>
      )}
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
        next = withKept(await load(route));
      } catch (e) {
        next = { name: "problem", text: errorText(e), ...(route.name !== "list" && { back: "/" }) };
      }
      if (n !== seq.current) return;
      setShown(next);
      if (missed) {
        missed = false;
        void refresh();
      }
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
  const { state, connection } = useStatewire<Live | undefined>({ transport });
  const head = state?.head;
  const heard = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (head === undefined) return;
    const was = heard.current;
    heard.current = head;
    // The first head too: a change between the first read and the stream's start shows without waiting for another.
    if (head !== was) void refresh();
  }, [head]);
  if (!s) return null;
  // Writes go over REST, so a dropped stream only means what's shown may be behind.
  return <Status value={<Offline connection={connection} className="border-b px-gutter py-1.5" />}>{screenOf(s)}</Status>;
}

function screenOf(s: Shown) {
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
  <Screen header={<Header title={<AppName />} back={back} />}>
    <Quiet>{text}</Quiet>
  </Screen>
);

async function start() {
  const reactRoot = createRoot(document.getElementById("root")!);
  const root = { render: (node: ReactNode) => reactRoot.render(<Page>{node}</Page>) };
  reportSelection();
  try {
    setMarkSpace(await alto.markSpace());
  } catch {
    setMarkSpace(0);
  }
  let id: string | undefined;
  try {
    id = (await alto.liveFile())?.actor;
    if (!id) id = (await alto.files.open({ kind: "Blueprints" }))?.ids[0];
  } catch (e) {
    return root.render(<Problem text={`Open Blueprints from Alto. (${errorText(e)})`} />);
  }
  if (!id) return root.render(<Problem text="Open a Blueprints file from Alto's Home." />);
  fileId = id;
  own = ownKept({
    left: () => shown?.name === "blueprint" && setShown(withKept({ ...shown, asking: undefined })),
    known: (_, now) => shown?.name === "blueprint" && shown.front && !now.has(askKey(shown.front.proposal.id)) && own.kept(askKey(shown.front.proposal.id)) !== undefined && setShown(withKept({ ...shown, asking: undefined })),
  });
  try {
    setWorker(await alto.liveWorkers.open(id));
  } catch (e) {
    return root.render(<Problem text={errorText(e)} />);
  }
  root.render(<App />);
}

void start();
