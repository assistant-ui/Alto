// A blueprint's screen (/b/<id> and /b/<id>?p=<n>): reading a blueprint whole under its constraints, or reviewing one
// proposal/edit as a diff with the review bar and ask form.
import { Button, confirm, Textarea } from "alto-ui";
import { DiffRows, LineCounts, patchLines, tally, type DiffLine } from "alto-ui/diff";
import { errorText } from "alto-ui/error-text";
import { ErrorLine } from "alto-ui/kit/error-line";
import { commitFirst, composing, escapes } from "alto-ui/keys";
import { History } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { flushSync } from "react-dom";
import { MAX_NOTE } from "../shared/limits";
import type { Proposal } from "../backend/src/schema";
import { Constraints } from "./constraints";
import { render } from "./markdown";
import { call, Colophon, decider, go, Header, isOwner, Link, post, Quiet, Screen, Time } from "./page";
import { blueprintShown, pageOf, type Asking, type BlueprintShown, type Summary, type View } from "./routes";
import { clearAsk, currentShown, thisVisit, patch, setShown, show } from "./state";
import { TooLong } from "./too-long";

/** What the change in front is, and where it stands, for the review bar's kicker. */
function whatOf(p: Proposal): string {
  if (p.edit) {
    if (p.status === "applied") return `Edit, version ${p.version}, in effect: waits for ${decider()}`;
    if (p.status === "returned") return `Edit, version ${p.version}: sent back to ${p.by} with a comment`;
    if (p.status === "acknowledged") return `Edit, version ${p.version}: ${decider()} said it looks good`;
    if (p.status === "archived") return `Edit, version ${p.version}, applied before the blueprint was removed`;
    return `Edit, version ${p.version}, ${p.status}`;
  }
  if (p.status === "returned") return `Proposal: sent back to ${p.by} with a comment`;
  if (p.status !== "pending") return `Proposal, ${p.status}`;
  if (p.kind === "constraint") return p.target === undefined ? `New constraint: waits for ${decider()}` : p.text ? `Constraint change: waits for ${decider()}` : `Constraint removal: waits for ${decider()}`;
  if (!p.text) return `Removal: waits for ${decider()}`;
  if (p.base === 0) return `New philosophy: waits for ${decider()}`;
  return `Philosophy change: waits for ${decider()}`;
}

const kindLine = (kind: "philosophy" | "spec" | undefined) =>
  kind === "philosophy" ? `A philosophy: only ${isOwner() ? "you change" : "the owner changes"} it.` : `A spec: agents edit it, and ${isOwner() ? "you look" : "the owner looks"} at each change.`;

/** The change that waits after `id` in the order you go through them (`was`), as `now` has them; else the first. */
function nextOf(was: Summary[], now: Summary[], id: number): Summary | undefined {
  const at = was.findIndex((w) => w.id === id);
  return (at < 0 ? [] : was.slice(at + 1)).map((w) => now.find((x) => x.id === w.id)).find(Boolean) ?? now.find((w) => w.id !== id);
}
/** What you go through after change `id`: the file's, or this blueprint's own where the file's list is cut before the next one. */
function orderOf({ page, waiting, waitingMore }: BlueprintShown, id: number): { rows: Summary[]; more?: boolean } {
  const cut = waitingMore && !waiting.slice(0, -1).some((w) => w.id === id);
  return cut && page.waiting?.some((w) => w.id === id) ? { rows: page.waiting, more: page.waitingMore } : { rows: waiting, more: waitingMore };
}
const open = (p: Pick<Summary, "blueprint" | "id">) => go(`/b/${p.blueprint}?p=${p.id}`, true);

/** A decision on the change in front, then the next change that waits for you (or the list, once nothing does). */
async function act(p: Proposal, path: string, body: unknown) {
  const cur = currentShown();
  if (cur?.name !== "blueprint") return;
  const was = cur.waiting;
  const { rows } = orderOf(cur, p.id);
  const id = cur.page.id;
  /** Still on this change: gone elsewhere meanwhile (Back, another change), its answer moves and replaces nothing. */
  const onScreen = thisVisit();
  const here = () => {
    const s = onScreen();
    return s?.name === "blueprint" && s.page.id === id && s.front?.proposal.id === p.id ? s : undefined;
  };
  patch({ busy: true, failed: undefined });
  try {
    await post(`/proposals/${p.id}/${path}`, body);
    clearAsk(p.id, cur.asking);
    // Decided: it moves on even when reading what waits now fails (then, by what waited before), so it's never sent twice.
    const [waiting, own] = await Promise.all([
      call<{ waiting: Summary[] }>("/blueprints").then(
        (r) => r.waiting,
        () => was.filter((w) => w.id !== p.id),
      ),
      // This blueprint's own, when it goes on by that. At a version, so it doesn't count as reading it.
      rows === was ? undefined : pageOf(id, cur.page.version ?? 1).then((r) => r.waiting, () => undefined),
    ]);
    const s = here();
    if (!s) return;
    const next = nextOf(rows, rows === was ? waiting : (own ?? s.page.waiting ?? []), p.id) ?? nextOf(was, waiting, p.id);
    if (next) open(next);
    else go("/", true);
  } catch (e) {
    if (!here()) return;
    const failed = errorText(e);
    // It may have changed meanwhile (revised, decided elsewhere): read it again, keep the words typed.
    try {
      const fresh = await blueprintShown(id, p.id);
      const s = here();
      if (s) setShown({ ...fresh, asking: s.asking, failed });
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
  const ready = !busy && field.text.trim().length <= MAX_NOTE && (field.kind === "reject" || !!field.text.trim());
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
      <TooLong text={field.text} most={MAX_NOTE} to="send it">
        <Textarea
          autoFocus
          aria-label={label}
          placeholder={label}
          rows={3}
          className="max-h-[40dvh]"
          value={field.text}
          readOnly={busy}
          onChange={(e) => patch({ asking: { ...field, text: e.target.value } })}
          onKeyDown={(e) => {
            // Enter and Esc while an input method composes are its own.
            if (composing(e)) return;
            if (escapes(e)) patch({ asking: undefined });
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !commitFirst(e)) e.currentTarget.form?.requestSubmit();
          }}
        />
      </TooLong>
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
    const here = data.waiting ?? waiting.filter((w) => w.blueprint === data.id);
    if (here.length) {
      const first = here[0]!;
      return (
        <div className={sheet}>
          <div>
            <p className={kicker}>{here.length === 1 ? `A change waits for ${decider()}` : `${here.length}${data.waitingMore ? "+" : ""} changes wait for ${decider()}`}</p>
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
          <Button size="lg" variant="outline" className="max-sm:w-full" disabled={busy} onClick={show}>
            Read it
          </Button>
        </div>
      </div>
    );
  }
  const p = front.proposal;
  const { rows, more } = orderOf(s, p.id);
  const at = rows.findIndex((w) => w.id === p.id);
  const next = at >= 0 ? (nextOf(rows, rows, p.id) ?? nextOf(waiting, waiting, p.id)) : undefined;
  const fresh = p.base === 0 && p.status === "pending" && p.kind !== "constraint";
  const conflict = front.conflict && !fresh;
  const decides = isOwner() && p.status === "pending";
  // A constraint's proposal conflicts only once that constraint is gone.
  const conflictLine =
    p.kind === "constraint"
      ? `The constraint it changes is gone.${decides ? " Reject it." : ""}`
      : `Written against version ${p.base}, and a newer version changed the same lines. ${decides ? "Send it back for a rewrite." : "It needs a rewrite first."}`;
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
          {rows.length > 1 && at >= 0 ? ` · ${at + 1} of ${rows.length}${more ? "+" : ""} waiting` : ""}
        </p>
        {front.since && (
          <p className="mt-1.5 text-sm">
            {s.whole ? "The whole change. " : `New since ${decider()} last looked, at revision ${front.seen}: only what changed since. `}
            <button type="button" className="underline underline-offset-2" onClick={() => patch({ whole: !s.whole })}>
              {s.whole ? "Only what's new" : "The whole change"}
            </button>
          </p>
        )}
        {!front.since && p.edit && front.seen > 0 && front.seen < p.revision && <p className="mt-1.5 text-sm">{`Revision ${p.revision}: only what it changed since it was sent back.`}</p>}
        {conflict && <p className="mt-1.5 text-sm text-destructive">{conflictLine}</p>}
        {said.slice(-3).map((n, i) => (
          <p key={i} className="mt-1.5 text-muted-foreground">
            <span className="font-medium text-foreground">{n.who === "owner" && isOwner() ? "You" : n.by}</span>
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
        {failed && <ErrorLine className="mt-1.5 text-sm">{failed}</ErrorLine>}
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
            {data.blueprint && (
              <Button asChild variant="ghost" size="lg" className="text-muted-foreground">
                <Link to={`/b/${data.id}`}>Read it whole</Link>
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function BlueprintScreen({ s }: { s: BlueprintShown }) {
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
            {data.removed ? "Removed " : data.blueprint ? `${kindLine(data.blueprint.kind)} Version ${data.blueprint.version}, ` : "A new philosophy, not yet acknowledged"}
            {data.blueprint && <Time at={data.blueprint.updated} />}
            {returned.length > 0 && ` · ${returned.length === 1 ? "1 change went" : `${returned.length} changes went`} back with a comment`}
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
