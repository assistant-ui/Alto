// The page's hunch reviews (backend/src/reviews.ts): the loop's steps as Simon meets them.
//   /r        Delegate: trust per principle over its last reviews; Calibrate: the philosophy edits waiting; the reviews
//   /r/<id>   one review. Verify: the agent's hunches, each checked against the code, with evidence that opens in the
//             diff. Compare: Simon agrees or disagrees with each verdict (a one-line note), and adds hunches it missed.
// He still reviews the change himself; this page is where his hunches meet the agent's. Quiet like the rest: one tap
// records an answer, nothing moves on its own.
import type { Answer, Evidence, Hunch, Miss, PrincipleTrust, Review, ReviewSummary, Trust } from "../backend/src/reviews";
import { el, inline } from "./markdown";

type Child = Node | string | undefined;
export interface Page {
  call<T>(path: string): Promise<T>;
  post<T>(path: string, body: unknown): Promise<T>;
  header(title: string, back?: string): void;
  link(path: string, props: Record<string, unknown>, ...children: Child[]): HTMLAnchorElement;
  time(at: number): HTMLElement;
  main: HTMLElement;
  foot: HTMLElement;
}

type Shown = { review: Review; answers: Answer[]; misses: Miss[]; principles: string[] };
type OpenProposal = { id: number; blueprint: string; reason: string; by: string; status: string; updated: number };

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A change's short name: board#684, life-hub@9d4b912, life-hub@9d4b912..f6a17b4. */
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
export function reviewRow(p: Page, r: ReviewSummary): HTMLAnchorElement {
  return p.link(
    `/r/${r.id}`,
    { className: "row" },
    el("span", { className: "row-title" }, `${shortRef(r.ref)} `, el("span", { className: "row-sub" }, r.title)),
    el("span", { className: "row-line" }, r.summary),
    el(
      "span",
      { className: "row-meta" },
      `${tally(r)} · `,
      p.time(r.created),
      ` · ${r.answered === r.hunches ? "judged" : r.answered ? `${r.answered} of ${r.hunches} judged` : "not judged yet"}`,
      r.misses ? ` · ${plural(r.misses, "miss", "misses")}` : "",
      r.needsSimon ? " · needs you" : "",
    ),
  );
}

const percent = (x: number | null) => (x === null ? "" : `${Math.round(x * 100)}%`);

function trustRow(t: Omit<PrincipleTrust, "principle" | "unwritten"> & { principle: string; unwritten?: boolean }, overall = false): HTMLElement {
  const judged = t.answered + t.missed;
  return el(
    "div",
    { className: `row trust${overall ? " overall" : ""}` },
    el("span", { className: "row-title" }, t.principle, t.unwritten ? el("span", { className: "tag" }, "not written yet") : undefined),
    judged ? el("span", { className: "rate" }, percent(t.agreement)) : undefined,
    el("span", { className: "row-line" }, judged ? [t.answered && `You agreed with ${t.agreed} of ${plural(t.answered, "verdict")}`, t.missed && `it missed ${plural(t.missed, "hunch", "hunches")} of yours`].filter(Boolean).join("; ").replace(/^i/, "I") : "Not judged yet"),
    el("span", { className: "row-meta" }, `Over ${plural(t.reviews, "review")} · ${t.held} of ${plural(t.hunches, "hunch", "hunches")} held up against the code`),
  );
}

/** /r: the reviews, trust per principle, and the philosophy edits the gardener proposed from them. */
export async function showReviews(p: Page): Promise<void> {
  const { reviews, trust } = await p.call<{ reviews: ReviewSummary[]; trust: Trust }>("/reviews");
  const philosophies = [...new Set(reviews.map((r) => r.blueprint))];
  const open = (await Promise.all(philosophies.map((b) => p.call<{ proposals: OpenProposal[] }>(`/proposals?status=pending&blueprint=${b}`).then((r) => r.proposals)))).flat();
  p.header("Reviews", "/");
  p.foot.replaceChildren();
  const waiting = reviews.filter((r) => r.waiting);
  const judged = reviews.filter((r) => !r.waiting);
  p.main.replaceChildren(
    ...(reviews.length
      ? [
          el(
            "section",
            { className: "group" },
            el("h2", {}, "Delegate"),
            el("p", { className: "lede" }, `How often you agree with the reviewer, per principle, over its last ${trust.window} reviews. Each hunch it missed counts against it.`),
            trustRow({ ...trust.overall, principle: "Every principle" }, true),
            ...trust.principles.map((t) => trustRow(t)),
          ),
          el(
            "section",
            { className: "group" },
            el("h2", {}, "Calibrate"),
            el("p", { className: "lede" }, "A one-off disagreement is error rate. When one principle diverges again and again, the gardener proposes a philosophy edit."),
            ...(open.length
              ? open.map((o) => p.link(`/b/${o.blueprint}?p=${o.id}`, { className: "row" }, el("span", { className: "row-line" }, o.reason), el("span", { className: "row-meta" }, `${o.by} · `, p.time(o.updated))))
              : [el("p", { className: "note small" }, "No philosophy edits wait for you.")]),
          ),
          ...(waiting.length ? [el("section", { className: "group" }, el("h2", {}, "Waiting for you"), ...waiting.map((r) => reviewRow(p, r)))] : []),
          ...(judged.length ? [el("section", { className: "group quiet" }, el("h2", {}, "Judged"), ...judged.map((r) => reviewRow(p, r)))] : []),
        ]
      : [el("p", { className: "note" }, "No reviews yet. An agent files one for each change it reviews, for you to compare with your own hunches.")]),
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

let shown: Shown | undefined;
/** The hunch whose note field is open, and what's typed in it. */
let noting: { hunch: string; text: string } | undefined;
/** The hunch whose answer is on its way (its buttons show it, nothing spins). */
let sending: string | undefined;
let problem: { hunch: string; text: string } | undefined;
let missText = "";
let missPrinciple = "";
let missBusy = false;
let missProblem: string | undefined;

/** /r/<id>: Verify, then Compare. */
export async function showReview(p: Page, id: number): Promise<void> {
  const data = await p.call<Shown>(`/reviews/${id}`);
  const paths = [...new Set(data.review.hunches.flatMap((h) => h.evidence.flatMap((e) => (e.path ? [e.path] : []))))];
  const anchors = new Map<string, string>();
  await Promise.all(paths.map(async (path) => {
    const a = await diffAnchor(path);
    if (a) anchors.set(path, a);
  }));
  if (shown?.review.id !== id) {
    noting = undefined;
    problem = undefined;
    missText = "";
    missPrinciple = "";
    missProblem = undefined;
  }
  shown = data;
  draw(p, anchors);
}

function draw(p: Page, anchors: Map<string, string>) {
  if (!shown) return;
  const { review: r, answers, misses } = shown;
  const s = r.subject;
  p.header(shortRef(r.ref), "/r");
  p.foot.replaceChildren();
  const answerOf = new Map(answers.map((a) => [a.hunch, a]));
  const judged = r.hunches.filter((h) => answerOf.has(h.id)).length;
  const size = s.additions !== undefined || s.deletions !== undefined ? `+${(s.additions ?? 0).toLocaleString("en-US")} −${(s.deletions ?? 0).toLocaleString("en-US")}${s.files !== undefined ? ` in ${plural(s.files, "file")}` : ""}` : "";
  const philosophy = r.philosophy.version ? `version ${r.philosophy.version}` : `its proposal #${r.philosophy.proposal}`;
  p.main.replaceChildren(
    el(
      "header",
      { className: "subject" },
      el("p", { className: "kicker" }, `${s.kind === "pr" ? "Pull request" : s.range?.includes("..") ? "Commits" : "Commit"} · ${s.repo}`),
      el("h2", { className: "subject-title" }, el("a", { href: s.url, target: "_blank", rel: "noopener noreferrer" }, s.title)),
      el("p", { className: "row-meta" }, [s.author && `${s.author}${s.agent ? " (an agent)" : ""}`, s.state, size].filter(Boolean).join(" · ")),
    ),
    ...(r.needsSimon.length ? [el("section", { className: "needs" }, el("h3", {}, "Needs you"), el("ul", {}, ...r.needsSimon.map((n) => el("li", {}, ...inline(n)))))] : []),
    el("p", { className: "summary" }, ...inline(r.summary)),
    el("p", { className: "colophon top" }, `${r.by} · `, p.time(r.created), ` · judged against the philosophy, ${philosophy}`),
    el(
      "section",
      { className: "group" },
      el("h2", {}, "Verify"),
      el("p", { className: "lede" }, "Its hunches in order of importance, each checked against the code. Fine means its hunch was wrong."),
      ...r.hunches.map((h) => hunchView(p, r, h, answerOf.get(h.id), anchors)),
    ),
    el(
      "section",
      { className: "group" },
      el("h2", {}, "Compare"),
      el("p", { className: "lede" }, `You judged ${judged} of ${r.hunches.length}. Add the hunches you had that it didn't: each counts against its trust.`),
      ...misses.map((m) => el("div", { className: "row miss" }, el("span", { className: "row-line" }, m.text), el("span", { className: "row-meta" }, `${m.principle ?? "No principle"} · `, p.time(m.at)))),
      missForm(p, anchors),
    ),
    el("p", { className: "colophon" }, "Your answers feed trust per principle and the gardener's look at the philosophy: ", p.link("/r", {}, "Reviews"), "."),
  );
}

function hunchView(p: Page, r: Review, h: Hunch, said: Answer | undefined, anchors: Map<string, string>): HTMLElement {
  const from = h.found ? r.hunches.find((x) => x.id === h.found) : undefined;
  const label = { fine: "Fine", problem: "Problem", exception: "Exception" }[h.verdict];
  return el(
    "section",
    { className: "hunch", id: h.id },
    el("p", { className: "hunch-head" }, el("span", { className: `verdict ${h.verdict}` }, label), el("span", { className: "principle" }, h.principle), h.unwritten ? el("span", { className: "tag" }, "not written yet") : undefined),
    el("h3", { className: "hunch-line" }, ...inline(h.hunch)),
    from ? el("p", { className: "found" }, `Came up while checking: ${from.hunch}`) : undefined,
    el("p", {}, ...inline(h.why)),
    h.fix ? el("p", {}, el("strong", {}, "Fix: "), ...inline(h.fix)) : undefined,
    h.philosophy ? el("p", {}, el("strong", {}, "The philosophy should say: "), ...inline(h.philosophy)) : undefined,
    h.underTheHood ? el("p", {}, el("strong", {}, "Under the hood: "), ...inline(h.underTheHood)) : undefined,
    h.evidence.length
      ? el(
          "ul",
          { className: "evidence" },
          ...h.evidence.map((e) => {
            const at = e.path ? `${e.path}${e.line ? `:${e.line}` : ""}` : undefined;
            const href = evidenceHref(r, e, anchors);
            const place = at ? (href ? el("a", { href, target: "_blank", rel: "noopener noreferrer" }, el("code", {}, at)) : el("code", {}, at)) : undefined;
            return el("li", {}, place, place ? " " : undefined, ...inline(e.text));
          }),
        )
      : undefined,
    judge(p, h, said, anchors),
  );
}

function judge(p: Page, h: Hunch, said: Answer | undefined, anchors: Map<string, string>): HTMLElement {
  const busy = sending === h.id;
  const button = (agree: boolean) =>
    el(
      "button",
      { type: "button", className: agree ? "agree" : "disagree", "aria-pressed": said?.agree === agree ? "true" : "false", disabled: busy, onclick: () => void answer(p, h, agree, said, anchors) },
      busy && said?.agree !== agree ? (agree ? "Agreeing" : "Disagreeing") : agree ? "Agree" : "Disagree",
    );
  const open = noting?.hunch === h.id;
  const note = open ? noteField(p, h, said, anchors) : undefined;
  return el(
    "div",
    { className: "judge" },
    el(
      "div",
      { className: "actions" },
      button(true),
      button(false),
      said && !open ? el("button", { type: "button", className: "plain", onclick: () => ((noting = { hunch: h.id, text: said.note ?? "" }), draw(p, anchors)) }, said.note ? "Edit note" : "Add a note") : undefined,
    ),
    note,
    said?.note && !open ? el("p", { className: "said owner" }, el("span", { className: "who" }, "You"), `: ${said.note}`) : undefined,
    problem?.hunch === h.id ? el("p", { className: "problem" }, problem.text) : undefined,
  );
}

function noteField(p: Page, h: Hunch, said: Answer | undefined, anchors: Map<string, string>): HTMLElement {
  const field = noting!;
  const label = said?.agree === false ? "Why? One line, optional." : "A note, one line.";
  const input = el("input", { type: "text", className: "ask-input line", "aria-label": label, placeholder: label, maxlength: 300, enterkeyhint: "done" });
  input.value = field.text;
  input.addEventListener("input", () => (field.text = input.value));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      noting = undefined;
      draw(p, anchors);
    }
  });
  const form = el(
    "form",
    {
      className: "ask",
      onsubmit: (e: Event) => {
        e.preventDefault();
        if (said) void answer(p, h, said.agree, said, anchors, field.text.trim());
      },
    },
    input,
    el("div", { className: "actions" }, el("button", { type: "submit", className: "primary", disabled: sending === h.id }, "Save note"), el("button", { type: "button", onclick: () => ((noting = undefined), draw(p, anchors)) }, "Skip")),
  );
  queueMicrotask(() => input.focus());
  return form;
}

/** One tap: the answer is recorded (a disagreement opens the note field); the review is read again. */
async function answer(p: Page, h: Hunch, agree: boolean, said: Answer | undefined, anchors: Map<string, string>, note?: string) {
  if (!shown || sending) return;
  const id = shown.review.id;
  sending = h.id;
  problem = undefined;
  draw(p, anchors);
  try {
    const keep = note ?? (said?.agree === agree ? said.note : undefined);
    await p.post(`/reviews/${id}/answer`, { hunch: h.id, agree, ...(keep && { note: keep }) });
    sending = undefined;
    noting = note === undefined && !agree ? { hunch: h.id, text: said?.note ?? "" } : undefined;
    shown = { ...shown, ...(await p.call<Shown>(`/reviews/${id}`)) };
  } catch (e) {
    sending = undefined;
    problem = { hunch: h.id, text: errorText(e) };
  }
  draw(p, anchors);
}

function missForm(p: Page, anchors: Map<string, string>): HTMLElement {
  const principles = shown?.principles ?? [];
  const input = el("input", { type: "text", className: "ask-input line", "aria-label": "A hunch you had that it missed", placeholder: "A hunch you had that it missed", maxlength: 300, enterkeyhint: "done" });
  input.value = missText;
  const select = el("select", { className: "ask-input line", "aria-label": "Its principle" }, el("option", { value: "" }, "No principle"), ...principles.map((q) => el("option", { value: q }, q)));
  select.value = missPrinciple;
  const add = el("button", { type: "submit", className: "primary", disabled: missBusy || !missText.trim() }, missBusy ? "Adding" : "Add");
  input.addEventListener("input", () => {
    missText = input.value;
    add.disabled = missBusy || !input.value.trim();
  });
  select.addEventListener("change", () => (missPrinciple = select.value));
  return el(
    "form",
    {
      className: "ask miss-form",
      onsubmit: (e: Event) => {
        e.preventDefault();
        void addMiss(p, anchors);
      },
    },
    input,
    el("div", { className: "actions" }, select, add),
    missProblem ? el("p", { className: "problem" }, missProblem) : undefined,
  );
}

async function addMiss(p: Page, anchors: Map<string, string>) {
  if (!shown || missBusy || !missText.trim()) return;
  const id = shown.review.id;
  missBusy = true;
  missProblem = undefined;
  draw(p, anchors);
  try {
    await p.post(`/reviews/${id}/miss`, { text: missText.trim(), ...(missPrinciple && { principle: missPrinciple }) });
    missText = "";
    missPrinciple = "";
    shown = { ...shown, ...(await p.call<Shown>(`/reviews/${id}`)) };
  } catch (e) {
    missProblem = errorText(e);
  }
  missBusy = false;
  draw(p, anchors);
}
