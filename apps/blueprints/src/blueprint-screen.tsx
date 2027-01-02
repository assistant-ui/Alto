// A blueprint's screen (/b/<id> and /b/<id>?p=<n>): reading a blueprint whole under its constraints, or reviewing one
// proposal/edit as a diff with the review bar and ask form.
import { Button, cn, confirm, Textarea } from "alto-ui";
import { useMinute } from "alto-ui/use-minute";
import { DiffRows, LineCounts, patchLines, tally, type DiffLine } from "alto-ui/diff";
import { errorText } from "alto-ui/error-text";
import { ErrorLine } from "alto-ui/kit/error-line";
import { Fold } from "alto-ui/kit/fold";
import { commitFirst, composing, escapes } from "alto-ui/keys";
import { History } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { MAX_NOTE } from "../shared/limits";
import type { Blueprint, Look, Note, Proposal } from "../backend/src/schema";
import { Constraints } from "./constraints";
import { render } from "./markdown";
import { call, Colophon, decider, go, Header, isOwner, Link, post, Quiet, Screen, Time } from "./page";
import { blueprintShown, editLine, pageOf, reasonLine, type Asking, type BlueprintShown, type Summary, type View } from "./routes";
import { clearAsk, currentShown, thisVisit, patch, saving, setShown, show, unsaved } from "./state";
import { TooLong } from "./too-long";

/** What the change in front is, and where it stands, for the review bar's kicker. */
function whatOf(p: Proposal): string {
  if (p.edit) {
    if (p.status === "applied") return `Edit, version ${p.version}, in effect: waits for ${decider()}`;
    if (p.status === "returned") return `Edit, version ${p.version}: sent back to ${p.by} with a comment`;
    if (p.status === "acknowledged") return `Edit, version ${p.version}: ${decider()} said it looks good`;
    if (p.status === "archived") return `Edit, version ${p.version}, archived`;
    return `Edit, version ${p.version}, ${p.status}`;
  }
  if (p.status === "returned") return `Proposal: sent back to ${p.by} with a comment`;
  if (p.status !== "pending") return `Proposal, ${p.status}`;
  if (p.kind === "constraint") return p.target === undefined ? `New constraint: waits for ${decider()}` : p.text ? `Constraint change: waits for ${decider()}` : `Constraint removal: waits for ${decider()}`;
  if (!p.text) return `Removal: waits for ${decider()}`;
  if (p.base === 0) return `New philosophy: waits for ${decider()}`;
  return `Philosophy change: waits for ${decider()}`;
}

function kindLine(bp: Pick<Blueprint, "kind" | "noLook">) {
  if (bp.kind === "philosophy") return `A philosophy: only ${isOwner() ? "you change" : "the owner changes"} it.`;
  return bp.noLook ? `No look needed. Agent edits go straight to history. Set by ${bp.noLook.by}: ${bp.noLook.reason}` : "A spec. Agent edits take effect right away and wait here for a look.";
}

async function changeLook(id: string, noLook: boolean) {
  const asked = thisVisit();
  if (noLook && !(await confirm({ title: "No look needed?", text: "Waiting and future edits go straight to history. Every version stays available. Proposals still need a decision.", action: "Skip looks" }))) return;
  const cur = asked();
  if (cur?.name !== "blueprint") return;
  const here = saving(cur.page);
  patch({ busy: true, failed: undefined });
  try {
    await post(`/blueprints/${id}/look`, { noLook, reason: noLook ? "The owner chose to skip looks for this spec." : "The owner wants to see new edits." });
    const fresh = await blueprintShown(id, undefined, cur.page.version);
    if (here()) setShown(fresh);
  } catch (e) {
    if (here()) patch({ busy: false, failed: errorText(e) });
  }
}

function EditList({ look, id }: { look: Look; id: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mb-3">
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <p className="min-w-0 font-medium">{editLine(look.edits.length, [...new Set(look.edits.map((e) => e.by))])}</p>
        <Button variant="ghost" className="-mx-2.5 text-muted-foreground" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Hide reasons" : "Show reasons"}
        </Button>
      </div>
      <Fold open={open}>
        {look.edits.map((e) => (
          <div key={e.id} className="flex flex-wrap items-center justify-between gap-2 border-b py-3">
            <Link className="min-w-0 flex-1 basis-44" to={`/b/${id}?p=${e.id}&single`}>
              {e.reason}
              {e.reply && <span className="block text-sm">Reply · {e.reply}</span>}
              <span className="block text-meta text-muted-foreground">{`Version ${e.version} · ${e.by}`}</span>
            </Link>
            {isOwner() && (
              <Button asChild variant="outline">
                <Link to={`/b/${id}?p=${e.id}&send`} aria-label={`Send back version ${e.version}`}>Send back</Link>
              </Button>
            )}
          </div>
        ))}
      </Fold>
    </div>
  );
}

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
/** The row `p` waits in: a blueprint's edits share one, whose number is the newest's. */
const rowOf = (rows: Summary[], p: Proposal) => (p.edit ? rows.find((w) => w.edit && w.blueprint === p.blueprint)?.id : undefined) ?? p.id;
const open = (p: Pick<Summary, "blueprint" | "id">) => go(`/b/${p.blueprint}?p=${p.id}`, true);

/** A decision on the change in front, then the next change that waits for you (or the list, once nothing does). */
async function act(p: Proposal, path: string, body: unknown) {
  const cur = currentShown();
  if (cur?.name !== "blueprint") return;
  const was = cur.waiting;
  const row = rowOf(was, p);
  const { rows } = orderOf(cur, row);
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
        () => was.filter((w) => w.id !== row),
      ),
      // This blueprint's own, when it goes on by that. At a version, so it doesn't count as reading it.
      rows === was ? undefined : pageOf(id, cur.page.version ?? 1).then((r) => r.waiting, () => undefined),
    ]);
    const s = here();
    if (!s) return;
    // Its other edits first: they still wait, maybe under the same number.
    const rest = p.edit ? waiting.find((w) => w.edit && w.blueprint === id) : undefined;
    const next = rest ?? nextOf(rows, rows === was ? waiting : (own ?? s.page.waiting ?? []), row) ?? nextOf(was, waiting, row);
    if (next) open(next);
    else go("/", true);
  } catch (e) {
    if (!here()) return;
    const failed = errorText(e);
    // It may have changed meanwhile (revised, decided elsewhere): read it again, keep the words typed.
    try {
      const fresh = await blueprintShown(id, p.id, undefined, !cur.front?.look);
      const s = here();
      // What came in since stays new until it was on screen (Said).
      if (fresh.front?.look && s?.front?.look) fresh.front.look.through = s.front.look.through;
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
      <TooLong text={field.text} most={MAX_NOTE} to="send it" />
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

/** How long a note that came in is on screen before it counts as read (ms): not one that comes as you press. */
const READ_MS = 1000;

/**
 * What was said on the change in front. Looks good closes every edit of a `look`, so none of their notes is left out, and
 * one that came in while it is open (after its `through`) is only covered once its end was on screen for a moment: until
 * then the server refuses Looks good. Out of sight in the box, it is one tap away.
 */
function Said({ notes, look }: { notes: Note[]; look?: Look }) {
  const box = useRef<HTMLDivElement>(null);
  const [out, setOut] = useState(false);
  const since = look?.through ?? Infinity;
  const news = notes.filter((n) => n.id > since).map((n) => n.id).join();
  useEffect(() => {
    if (!news) return;
    const left = new Set(news.split(","));
    const inView = new Map<string, number>();
    const seen = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        const id = (target as HTMLElement).dataset.end!;
        clearTimeout(inView.get(id));
        inView.delete(id);
        if (isIntersecting && left.has(id)) inView.set(id, window.setTimeout(() => read(id), READ_MS));
      }
      setOut([...left].some((id) => !inView.has(id)));
    });
    const read = (id: string) => {
      left.delete(id);
      const front = currentShown()?.name === "blueprint" ? (currentShown() as BlueprintShown).front : undefined;
      if (!left.size && front?.look) patch({ front: { ...front, look: { ...front.look, through: Math.max(...news.split(",").map(Number)) } }, failed: undefined });
    };
    for (const id of left) seen.observe(box.current!.querySelector(`[data-end="${id}"]`)!);
    return () => {
      seen.disconnect();
      for (const timer of inView.values()) clearTimeout(timer);
      setOut(false);
    };
  }, [news]);
  const toNews = () => {
    const first = box.current!.querySelector(`[data-end="${news.split(",")[0]}"]`)!.parentElement!;
    box.current!.scrollTop += first.getBoundingClientRect().top - box.current!.getBoundingClientRect().top;
  };
  return (
    <>
      <div ref={box} className={cn(look && "max-h-[40dvh] overflow-y-auto")}>
        {notes.map((n) => (
          <p key={n.id} className="mt-1.5 text-muted-foreground">
            <span className="font-medium text-foreground">{n.who === "owner" && isOwner() ? "You" : n.by}</span>
            {`: ${n.kind === "revised" ? `revised: ${n.text ?? ""}` : (n.text ?? "")}`}
            <span data-end={n.id} className="inline-block h-px w-px" />
          </p>
        ))}
      </div>
      {news && out && (
        <p role="status" className="mt-1.5 text-sm">
          {"A new reply came in. "}
          <button type="button" className="underline underline-offset-2" onClick={toNews}>
            Show it
          </button>
        </p>
      )}
    </>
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
            <p>{reasonLine(first)}</p>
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
  const { proposal: p, look } = front;
  const row = rowOf(waiting, p);
  const { rows, more } = orderOf(s, row);
  const at = rows.findIndex((w) => w.id === row);
  const next = at >= 0 ? (nextOf(rows, rows, row) ?? nextOf(waiting, waiting, row)) : undefined;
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
  // A look comes with just the notes it shows (the backend's IN_LOOK).
  const said = look ? front.notes : front.notes.filter((n) => n.kind === "archived" || n.kind === "comment" || n.kind === "reply" || (n.kind === "revised" && n.revision > 1));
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
      : look
        ? [
            <Button key="a" size="lg" disabled={busy || stale} className="max-sm:flex-1" onClick={() => void act(p, "acknowledge", { revision: p.revision, current: look.version, through: look.through })}>
              {busy ? "Saying so" : "Looks good"}
            </Button>,
          ]
        : p.edit && p.status === "applied"
          ? [
              <Button key="c" size="lg" variant="outline" disabled={busy || stale} className="max-sm:flex-1" onClick={() => ask("comment")}>
                Send back
              </Button>,
            ]
          : [];
  return (
    <div className={sheet}>
      <div>
        <p className={kicker}>{look ? (look.base ? `Version ${look.base} to ${look.version}` : `New through version ${look.version}`) : whatOf(p)}</p>
        {!look && <p className="font-medium">{p.reason}</p>}
        <p className="mt-0.5 text-meta text-muted-foreground">
          {look ? `${look.edits.length} ${look.edits.length === 1 ? "edit" : "edits"} · ` : `${p.by} · `}
          <Time at={p.updated} />
          {!look && p.revision > 1 ? ` · revision ${p.revision}` : ""}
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
        <Said notes={look ? said : said.slice(-3)} look={look} />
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
  // A constraint another window sent may have waited too long by now (unsaved).
  useMinute();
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
  const ruled = data.constraints.length > 0 || !!s.rule || unsaved(s).length > 0;
  return (
    <Screen header={<Header title={title} back="/" extra={historyLink} />} foot={<ReviewBar s={s} lines={lines} nextHunk={nextHunk} />}>
      {front ? (
        <>
          {front.look && <EditList key={data.id} look={front.look} id={data.id} />}
          {front.look && !lines.length ? <Quiet>No change to the text since the last look.</Quiet> : (
            <div ref={diff} className="overflow-hidden rounded-surface border">
              <DiffRows lines={lines} />
            </div>
          )}
        </>
      ) : (
        <>
          {ruled && <Constraints s={s} />}
          {data.removed ? <Quiet>Removed. Its versions stay in its history.</Quiet> : render(data.text ?? "")}
          <Colophon>
            {data.removed ? "Removed " : data.blueprint ? `${kindLine(data.blueprint)} Version ${data.blueprint.version}, ` : "A new philosophy, not yet acknowledged"}
            {data.blueprint && <Time at={data.blueprint.updated} />}
            {returned.length > 0 && ` · ${returned.length === 1 ? "1 change went" : `${returned.length} changes went`} back with a comment`}
            {!!data.reviews && " · "}
            {!!data.reviews && (
              <Link to="/r" className="underline underline-offset-2">
                {data.reviews === 1 ? "1 review judged against it" : `${data.reviews} reviews judged against it`}
              </Link>
            )}
            {data.blueprint?.kind === "spec" && !data.removed && isOwner() && !s.rule && (
              <>
                {" · "}
                <button type="button" disabled={s.busy} className="underline underline-offset-2" onClick={() => void changeLook(data.id, !data.blueprint?.noLook)}>
                  {data.blueprint.noLook ? "Show new edits" : "No look needed"}
                </button>
              </>
            )}
            {!ruled && data.blueprint?.kind === "spec" && !data.removed && isOwner() && (
              <>
                {" · "}
                <button type="button" className="underline underline-offset-2" disabled={s.busy} onClick={() => patch({ rule: { key: crypto.randomUUID(), text: "" }, failed: undefined })}>
                  Add a constraint
                </button>
              </>
            )}
          </Colophon>
          {!s.rule && s.failed && <ErrorLine className="mt-2 text-sm">{s.failed}</ErrorLine>}
        </>
      )}
    </Screen>
  );
}
