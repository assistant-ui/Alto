// Blueprints' page: for reading. The list of blueprints (philosophies and specs), what waits for you, and the feed of
// agents' edits; one blueprint as a typographic page; every change as a plain file diff. A proposal is acknowledged in
// one tap; rejecting and commenting take a line. An edit is in effect already: a comment sends it back to the agent
// that made it. Quiet: no spinners, nothing moves on its own; it reads again only when you come back to it. Everything
// is read from and written to the file's LiveWorker (backend/src/index.ts); nothing is kept here.
//
// Routes (the page's own paths, so a shell can open one: appos:navigate):
//   /                    what waits for you, the newest edits, the blueprints
//   /b/<id>              a blueprint, read whole; ?p=<n> puts that change in front, as its diff
//   /b/<id>/history      its versions (who made each, why, when) and what wasn't taken
//   /b/<id>/v/<n>        version n, as its diff from the one before
//   /r                   hunch reviews: trust per principle, the philosophy edits waiting, the reviews (reviews.ts)
//   /r/<n>               one review: its hunches, your agree or disagree on each, and the hunches it missed
import "./styles.css";
import { appos, CloudError, type LiveWorker } from "appos-client";
import { unified } from "../backend/src/diff";
import type { Blueprint, Note, Proposal, VersionMeta } from "../backend/src/store";
import { diffView, tally } from "./diffview";
import { el, render } from "./markdown";
import { reviewRow, showReview, showReviews, type Page as ReviewPage } from "./reviews";
import type { ReviewSummary } from "../backend/src/reviews";

type Listed = Omit<Blueprint, "text"> & { pending: number; returned: number; reads: number; summary: string };
type Summary = Omit<Proposal, "text"> & { title: string };
type View = { proposal: Proposal; notes: Note[]; conflict: boolean; diff: string };
type Page = { blueprint: (Omit<Blueprint, "text" | "garden"> & { text?: undefined }) | null; id: string; version?: number; text?: string; previous?: string; open: View[]; history: VersionMeta[]; reviews?: number };

const bar = document.querySelector<HTMLElement>(".bar")!;
const page = document.querySelector<HTMLElement>(".page")!;
const review = document.querySelector<HTMLElement>(".review")!;

let worker: LiveWorker | undefined;
let problem: string | undefined;
/** What an action said went wrong, shown in the review bar until the next one. */
let failed: string | undefined;
/** The review bar's open field: a comment, or a rejection's reason. */
let asking: { kind: "comment" | "reject"; text: string } | undefined;
/** An action on its way: its button shows it, nothing spins. */
let busy = false;
let hunks: HTMLElement[] = [];
let hunkAt = -1;

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await worker!.fetch(path, init);
  const body = (await res.json().catch(() => null)) as (T & { error?: string; message?: string }) | null;
  if (!res.ok) throw new Error(body?.message ?? `Blueprints answered ${res.status}.`);
  return body as T;
}
const post = <T>(path: string, body: unknown) => call<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

function when(at: number): string {
  const s = (Date.now() - at) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const d = new Date(at);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(d.getFullYear() !== new Date().getFullYear() && { year: "numeric" }) });
}
const exactly = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const time = (at: number) => el("time", { datetime: new Date(at).toISOString(), title: exactly(at) }, when(at));

/** A static icon (no motion): a chevron back, or a clock for history. */
function icon(name: "back" | "history"): SVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "icon");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", name === "back" ? "M10 3L5 8l5 5" : "M8 4v4l2.5 1.5M14 8A6 6 0 1 1 2 8a6 6 0 0 1 12 0z");
  svg.append(path);
  return svg;
}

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
function go(path: string) {
  if (location.pathname + location.search !== path) history.pushState(null, "", path);
  asking = undefined;
  failed = undefined;
  window.scrollTo(0, 0);
  void show();
}
const link = (path: string, props: Record<string, unknown>, ...children: (Node | string | undefined)[]) =>
  el(
    "a",
    {
      href: path,
      ...props,
      onclick: (e: MouseEvent) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        go(path);
      },
    },
    ...children,
  );

// The header.

let markSpace = 0;
function header(title: string, back?: string, extra?: Node) {
  bar.style.paddingInlineStart = markSpace ? `${markSpace + 8}px` : "";
  bar.replaceChildren(
    back ? link(back, { className: "back", "aria-label": "Back" }, icon("back")) : el("span"),
    el("h1", {}, title),
    extra ?? el("span"),
  );
}

/** What the reviews' page module (reviews.ts) draws with. */
const reviewPage: ReviewPage = { call, post, header, link, time, main: page, foot: review };

// The list.

async function showList() {
  const [{ blueprints, waiting, edits }, { reviews }] = await Promise.all([call<{ blueprints: Listed[]; waiting: Summary[]; edits: Summary[] }>("/blueprints"), call<{ reviews: ReviewSummary[] }>("/reviews")]);
  const unjudged = reviews.filter((r) => r.waiting);
  const titles = new Map(blueprints.map((b) => [b.id, b.title]));
  const pending = waiting.filter((p) => p.status === "pending");
  const returned = waiting.filter((p) => p.status === "returned");
  header("Blueprints");
  review.replaceChildren();
  const row = (p: Summary, meta?: string) =>
    link(
      `/b/${p.blueprint}?p=${p.id}`,
      { className: "row" },
      el("span", { className: "row-title" }, titles.get(p.blueprint) ?? p.title, p.base === 0 && p.status === "pending" ? el("span", { className: "count" }, "new") : undefined),
      el("span", { className: "row-line" }, p.reason),
      el("span", { className: "row-meta" }, `${p.by} · `, time(p.updated), meta ?? (p.revision > 1 ? " · revised" : "")),
    );
  const group = (title: string, list: Listed[]) =>
    list.length
      ? [
          el(
            "section",
            { className: "group" },
            el("h2", {}, title),
            ...list.map((b) =>
              link(
                `/b/${b.id}`,
                { className: "row" },
                el("span", { className: "row-title" }, b.title, b.pending ? el("span", { className: "count" }, b.pending === 1 ? "1 change" : `${b.pending} changes`) : undefined),
                b.summary ? el("span", { className: "row-line" }, b.summary) : undefined,
                el("span", { className: "row-meta" }, `Version ${b.version} · `, time(b.updated)),
              ),
            ),
          ),
        ]
      : [];
  const applied = edits.filter((p) => p.status === "applied");
  page.replaceChildren(
    ...(pending.length ? [el("section", { className: "group" }, el("h2", {}, "Waiting for you"), ...pending.map((p) => row(p, p.kind === "spec" ? " · a constraint" : undefined)))] : []),
    ...(applied.length ? [el("section", { className: "group" }, el("h2", {}, "Changes"), ...applied.slice(0, 12).map((p) => row(p, ` · version ${p.version}`)))] : []),
    ...group("Philosophy", blueprints.filter((b) => b.kind === "philosophy")),
    ...group("Specs", blueprints.filter((b) => b.kind === "spec")),
    ...(blueprints.length ? [] : [el("p", { className: "note" }, "No blueprints yet. Agents write specs and propose philosophies here.")]),
    ...(reviews.length
      ? [
          el(
            "section",
            { className: "group" },
            el("h2", {}, "Reviews"),
            ...unjudged.slice(0, 5).map((r) => reviewRow(reviewPage, r)),
            link("/r", { className: "row" }, el("span", { className: "row-line" }, unjudged.length > 5 ? `All ${reviews.length} reviews, and how often you agree` : "All reviews, and how often you agree")),
          ),
        ]
      : []),
    ...(returned.length ? [el("section", { className: "group quiet" }, el("h2", {}, "Sent back with your comment"), ...returned.map((p) => row(p, ` · waits for ${p.by}`)))] : []),
  );
}

// A blueprint, and a change in front.

let current: { page: Page; front?: View } | undefined;

async function showBlueprint(id: string, focus?: number) {
  const data = await call<Page>(`/blueprints/${id}`);
  // The change asked for: an open one, or any other (an edit in the feed, one from its history).
  let front = data.open.find((v) => v.proposal.id === focus);
  if (focus !== undefined && !front) {
    const v = await call<View>(`/proposals/${focus}`);
    if (v.proposal.blueprint === id) front = v;
  }
  current = { page: data, ...(front && { front }) };
  drawBlueprint();
}

const kindLine = (kind: "philosophy" | "spec" | undefined) => (kind === "philosophy" ? "A philosophy: only you change it." : "A spec: agents edit it, and you see each change.");

function drawBlueprint() {
  if (!current) return;
  const { page: data, front } = current;
  const title = data.blueprint?.title ?? front?.proposal.text.match(/^#\s+(.+)$/m)?.[1] ?? data.id;
  header(title, "/", data.blueprint ? link(`/b/${data.id}/history`, { className: "tool", "aria-label": "History", title: "History" }, icon("history")) : undefined);
  const returned = data.open.filter((v) => v.proposal.status === "returned" && v !== front);
  if (front) {
    const d = diffView(front.diff);
    hunks = d.hunks;
    hunkAt = -1;
    page.replaceChildren(d.node);
  } else {
    hunks = [];
    page.replaceChildren(
      render(data.text ?? ""),
      el(
        "p",
        { className: "colophon" },
        `${kindLine(data.blueprint?.kind)} Version ${data.blueprint?.version ?? 0}, `,
        data.blueprint ? time(data.blueprint.updated) : "",
        returned.length ? ` · ${returned.length === 1 ? "1 change went" : `${returned.length} changes went`} back with your comment` : "",
        data.reviews ? " · " : "",
        data.reviews ? link("/r", {}, data.reviews === 1 ? "1 review judged against it" : `${data.reviews} reviews judged against it`) : "",
      ),
    );
  }
  drawReview(front, data);
}

function drawReview(front: View | undefined, data: Page) {
  const pending = data.open.filter((v) => v.proposal.status === "pending").sort((a, b) => a.proposal.id - b.proposal.id);
  if (!front) {
    // Reading it whole: what waits for you is one tap away.
    if (!pending.length) return review.replaceChildren();
    const first = pending[0]!.proposal;
    return review.replaceChildren(
      el(
        "div",
        { className: "sheet" },
        el("div", { className: "about" }, el("p", { className: "kicker" }, pending.length === 1 ? "A change waits for you" : `${pending.length} changes wait for you`), el("p", { className: "reason" }, first.reason)),
        el("div", { className: "controls" }, el("div", { className: "actions" }, el("button", { type: "button", className: "primary", onclick: () => focusOn(first.id) }, "Review"))),
      ),
    );
  }
  const p = front.proposal;
  const at = pending.findIndex((v) => v.proposal.id === p.id);
  const fresh = p.base === 0 && p.status === "pending";
  const edit = p.version !== undefined && (p.status === "applied" || p.status === "returned");
  const conflict = front.conflict && !fresh;
  const { added, removed } = tally(front.diff);
  const said = front.notes.filter((n) => n.kind === "comment" || n.kind === "reply" || (n.kind === "revised" && n.revision > 1));
  const field = asking;
  const buttons =
    p.status === "pending"
      ? [
          el("button", { type: "button", className: "primary", disabled: busy || conflict, onclick: () => void acknowledge(p) }, busy ? "Acknowledging" : "Acknowledge"),
          el("button", { type: "button", disabled: busy, onclick: () => ask("comment") }, "Comment"),
          el("button", { type: "button", disabled: busy, onclick: () => ask("reject") }, "Reject"),
        ]
      : edit
        ? [el("button", { type: "button", disabled: busy, onclick: () => ask("comment") }, "Comment")]
        : [];
  const actions = field ? renderAsk(p, field) : buttons.length ? el("div", { className: "actions" }, ...buttons) : undefined;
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
  review.replaceChildren(
    el(
      "div",
      { className: "sheet" },
      el(
        "div",
        { className: "about" },
        el("p", { className: "kicker" }, what),
        el("p", { className: "reason" }, p.reason),
        el(
          "p",
          { className: "meta" },
          `${p.by} · `,
          time(p.updated),
          p.revision > 1 ? ` · revision ${p.revision}` : "",
          ` · ${changeWords(added, removed)}`,
          pending.length > 1 && at >= 0 ? ` · ${at + 1} of ${pending.length}` : "",
        ),
        conflict ? el("p", { className: "problem" }, `Written against version ${p.base}, and a newer version changed the same lines. Comment to send it back for a rewrite.`) : undefined,
        ...said.slice(-3).map((n) => el("p", { className: `said ${n.who}` }, el("span", { className: "who" }, n.who === "owner" ? "You" : n.by), `: ${n.kind === "revised" ? `revised: ${n.text ?? ""}` : (n.text ?? "")}`)),
        failed ? el("p", { className: "problem" }, failed) : undefined,
      ),
      el(
        "div",
        { className: "controls" },
        actions,
        !field
          ? el(
              "div",
              { className: "nav" },
              hunks.length > 1 ? el("button", { type: "button", onclick: nextHunk }, "Next change") : undefined,
              pending.length > 1 && at >= 0 ? el("button", { type: "button", onclick: () => focusOn(pending[(at + 1) % pending.length]!.proposal.id) }, "Next proposal") : undefined,
              link(`/b/${data.id}`, { className: "button" }, "Read it whole"),
            )
          : undefined,
      ),
    ),
  );
}

const changeWords = (added: number, removed: number) => [added && `${added} line${added === 1 ? "" : "s"} added`, removed && `${removed} removed`].filter(Boolean).join(", ") || "no line changes";

function renderAsk(p: Proposal, field: { kind: "comment" | "reject"; text: string }): HTMLElement {
  const label = field.kind === "comment" ? `What should change? It goes back to ${p.by}.` : "Why not? (optional)";
  const input = el("textarea", { className: "ask-input", "aria-label": label, placeholder: label, rows: 3, maxlength: 4000 });
  input.value = field.text;
  const send = el("button", { type: "submit", className: "primary", disabled: busy || (field.kind === "comment" && !field.text.trim()) }, field.kind === "comment" ? "Send back" : "Reject");
  input.addEventListener("input", () => {
    field.text = input.value;
    send.disabled = busy || (field.kind === "comment" && !input.value.trim());
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") cancelAsk();
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) form.requestSubmit();
  });
  const form = el(
    "form",
    {
      className: "ask",
      onsubmit: (e: Event) => {
        e.preventDefault();
        if (field.kind === "comment") void comment(p, field.text.trim());
        else void reject(p, field.text.trim());
      },
    },
    input,
    el("div", { className: "actions" }, send, el("button", { type: "button", onclick: cancelAsk }, "Cancel")),
  );
  queueMicrotask(() => input.focus());
  return form;
}

function ask(kind: "comment" | "reject") {
  asking = { kind, text: "" };
  failed = undefined;
  drawBlueprint();
}
function cancelAsk() {
  asking = undefined;
  drawBlueprint();
}
function focusOn(id: number) {
  history.replaceState(null, "", `${location.pathname}?p=${id}`);
  const v = current?.page.open.find((x) => x.proposal.id === id);
  if (current && v) current.front = v;
  asking = undefined;
  failed = undefined;
  window.scrollTo(0, 0);
  drawBlueprint();
}
function nextHunk() {
  if (!hunks.length) return;
  hunkAt = (hunkAt + 1) % hunks.length;
  hunks[hunkAt]!.scrollIntoView({ block: "center" });
}

/** An action, then the blueprint read again. */
async function act(p: Proposal, path: string, body: unknown) {
  busy = true;
  failed = undefined;
  drawBlueprint();
  const id = current?.page.id ?? p.blueprint;
  try {
    await post(`/proposals/${p.id}/${path}`, body);
    asking = undefined;
    busy = false;
    // A decision on a proposal: the blueprint as it is now. A comment: that change, with your comment.
    const stay = path === "comment";
    if (!stay) history.replaceState(null, "", location.pathname);
    await showBlueprint(id, stay ? p.id : undefined);
    window.scrollTo(0, 0);
  } catch (e) {
    busy = false;
    failed = errorText(e);
    // It may have changed meanwhile (revised, decided elsewhere): read it again, keep the words typed.
    try {
      const keep = asking;
      await showBlueprint(id, p.id);
      asking = keep;
    } catch {
      // The failure above says enough.
    }
    drawBlueprint();
  }
}
const acknowledge = (p: Proposal) => act(p, "acknowledge", { revision: p.revision });
const comment = (p: Proposal, text: string) => act(p, "comment", { revision: p.revision, text });
const reject = (p: Proposal, note: string) => act(p, "reject", { revision: p.revision, ...(note && { note }) });

// History and versions.

async function showHistory(id: string) {
  const [data, closed] = await Promise.all([call<Page>(`/blueprints/${id}`), call<{ proposals: Summary[] }>(`/proposals?status=all&blueprint=${id}`)]);
  header(data.blueprint?.title ?? id, `/b/${id}`);
  review.replaceChildren();
  const notTaken = closed.proposals.filter((p) => p.status === "rejected" || p.status === "withdrawn");
  page.replaceChildren(
    el(
      "section",
      { className: "group" },
      el("h2", {}, "Versions"),
      ...data.history.map((v) =>
        link(
          `/b/${id}/v/${v.version}`,
          { className: "row" },
          el("span", { className: "row-title" }, `Version ${v.version}`),
          v.reason ? el("span", { className: "row-line" }, v.reason) : undefined,
          el("span", { className: "row-meta" }, v.by ? `${v.by} · ` : "", time(v.at)),
        ),
      ),
    ),
    ...(notTaken.length
      ? [
          el(
            "section",
            { className: "group quiet" },
            el("h2", {}, "Not taken"),
            ...notTaken.map((p) => link(`/b/${id}?p=${p.id}`, { className: "row" }, el("span", { className: "row-line" }, p.reason), el("span", { className: "row-meta" }, `${p.by} · ${p.status === "rejected" ? "rejected" : "withdrawn"} `, time(p.decided ?? p.updated)))),
          ),
        ]
      : []),
  );
}

async function showVersion(id: string, version: number) {
  const data = await call<Page>(`/blueprints/${id}?version=${version}`);
  const meta = data.history.find((v) => v.version === version);
  header(`${data.blueprint?.title ?? id}, version ${version}`, `/b/${id}/history`);
  review.replaceChildren();
  const d = diffView(unified(data.previous ?? "", data.text ?? ""));
  hunks = d.hunks;
  page.replaceChildren(
    meta ? el("p", { className: "colophon top" }, meta.reason ?? "", meta.by ? ` · ${meta.by} · ` : " · ", time(meta.at), meta.proposal ? " · " : "", meta.proposal ? link(`/b/${id}?p=${meta.proposal}`, {}, "its conversation") : "") : el("span"),
    d.node,
  );
}

// Start.

async function show() {
  const route = routeOf(location);
  try {
    if (route.name === "list") await showList();
    else if (route.name === "blueprint") await showBlueprint(route.id, route.focus);
    else if (route.name === "history") await showHistory(route.id);
    else if (route.name === "reviews") await showReviews(reviewPage);
    else if (route.name === "review") await showReview(reviewPage, route.id);
    else await showVersion(route.id, route.version);
    problem = undefined;
  } catch (e) {
    problem = errorText(e);
    header("Blueprints", route.name === "list" ? undefined : "/");
    review.replaceChildren();
    page.replaceChildren(el("p", { className: "note" }, problem));
  }
}

async function start() {
  try {
    markSpace = await appos.markSpace();
  } catch {
    markSpace = 0;
  }
  let id: string | undefined;
  try {
    id = (await appos.liveFile())?.actor;
    if (!id) id = (await appos.files.open({ kind: "Blueprints" }))?.ids[0];
  } catch (e) {
    header("Blueprints");
    page.replaceChildren(el("p", { className: "note" }, `Open Blueprints from appOS. (${errorText(e)})`));
    return;
  }
  if (!id) {
    header("Blueprints");
    page.replaceChildren(el("p", { className: "note" }, "Open a Blueprints file from appOS's Home."));
    return;
  }
  try {
    worker = await appos.liveWorkers.open(id);
  } catch (e) {
    header("Blueprints");
    page.replaceChildren(el("p", { className: "note" }, errorText(e)));
    return;
  }
  await show();
  window.addEventListener("popstate", () => void show());
  // What came while you were away shows when you come back, never under your eyes.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && worker && !busy && !asking) void show();
  });
}

void start();
