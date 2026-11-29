// Harvest's page: the file's items, newest first, for a person to triage.
// Each item's first line is its title; the rest folds under it. Every triage
// but keep says why: Park, Kill and putting an item back in New ask for a
// reason first. The last reason (a person's, or an agent's from harvest mark,
// with its links) shows under the item. Everything is read from and written to
// the file's LiveWorker (backend/index.ts); nothing is kept here.
import "./styles.css";
import { appos, CloudError, type LiveWorker } from "appos-client";
import type { Item, Mark, Page, State } from "../backend/src/items";

/** `agent`: a state only an agent sets, shown while it has items (or is the one showing). */
const FILTERS: { state: State; label: string; empty: string; agent?: true }[] = [
  { state: "new", label: "New", empty: "Nothing new." },
  { state: "needs-owner", label: "Needs you", empty: "Nothing needs you.", agent: true },
  { state: "in-progress", label: "In progress", empty: "Nothing in progress.", agent: true },
  { state: "snoozed", label: "Snoozed", empty: "Nothing snoozed.", agent: true },
  { state: "keep", label: "Kept", empty: "Nothing kept." },
  { state: "park", label: "Parked", empty: "Nothing parked." },
  { state: "kill", label: "Killed", empty: "Nothing killed." },
  { state: "fixed", label: "Fixed", empty: "Nothing fixed.", agent: true },
  { state: "invalid", label: "Invalid", empty: "Nothing invalid.", agent: true },
];
/** How a mark reads: "Fixed: <note>". */
const MARKED: Record<State, string> = { new: "Reopened", "in-progress": "In progress", snoozed: "Snoozed", keep: "Keep", park: "Park", kill: "Kill", fixed: "Fixed", invalid: "Invalid", "needs-owner": "Needs you" };
const ACTIONS: { state: State; label: string }[] = [
  { state: "keep", label: "Keep" },
  { state: "park", label: "Park" },
  { state: "kill", label: "Kill" },
];
/** What the reason field asks, and its button, for each state the page asks a reason for (every one but keep). */
const ASK: Partial<Record<State, { question: string; button: string }>> = {
  new: { question: "Why put it back in New?", button: "Reopen" },
  park: { question: "Why park it?", button: "Park" },
  kill: { question: "Why kill it?", button: "Kill" },
};

const nav = document.querySelector<HTMLElement>(".filter")!;
const list = document.querySelector<HTMLElement>(".list")!;
const footer = document.querySelector<HTMLElement>(".post")!;

let worker: LiveWorker | undefined;
let filter: State = "new";
let items: Item[] = [];
let next: number | undefined;
let counts = Object.fromEntries(FILTERS.map((f) => [f.state, 0])) as Record<State, number>;
let loaded = false;
let problem: string | undefined;
const open = new Set<string>();
/** Whole texts of items whose list entry was cut (a long log). */
const whole = new Map<string, string>();
const failed = new Map<string, string>();
/** The item whose reason field is open, the state it would go to, and what's typed so far. */
let asking: { id: string; to: State; note: string } | undefined;

type Props = Record<string, unknown> & { className?: string };
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: (Node | string | false | undefined)[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || (v === false && !k.startsWith("aria-"))) continue;
    if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v as EventListener);
    else if (k === "className" || k === "textContent" || k === "title" || k === "disabled" || k === "type") (node as unknown as Record<string, unknown>)[k] = v;
    else node.setAttribute(k, String(v));
  }
  for (const c of children) if (c !== undefined && c !== false) node.append(c);
  return node;
}

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await worker!.fetch(path, init);
  const body = (await res.json().catch(() => null)) as (T & { error?: string; message?: string }) | null;
  if (!res.ok) throw new Error(body?.message ?? `Harvest answered ${res.status}.`);
  return body as T;
}

/** The first non-empty line, and what follows it. */
function split(text: string): { title: string; rest: string } {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const i = lines.findIndex((l) => l.trim());
  if (i < 0) return { title: "(empty)", rest: "" };
  return { title: lines[i]!.trim(), rest: lines.slice(i + 1).join("\n").replace(/^\n+/, "").replace(/\s+$/, "") };
}

const size = (chars: number) => (chars < 1024 ? `${chars} characters` : chars < 1024 * 1024 ? `${Math.round(chars / 1024)} KB` : `${(chars / 1024 / 1024).toFixed(1)} MB`);

function when(at: number): string {
  const s = (Date.now() - at) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** Where it came from, small: card, repo, commit, run, folder. */
function fromLine(item: Item): string {
  const f = item.from;
  return [f.card, f.repo, f.commit && f.commit.slice(0, 7), f.run && `run ${f.run.slice(0, 8)}`, f.cwd].filter(Boolean).join(" · ");
}

const chevron = (isOpen: boolean) => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("class", "chevron");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", isOpen ? "M4 6l4 4 4-4" : "M6 4l4 4-4 4");
  svg.append(path);
  return svg;
};

/** A link of a mark: a URL (a GitHub PR or issue as repo#n), owner/repo#n, or a card key as text. */
function markLink(link: string): Node {
  const gh = /^https:\/\/github\.com\/[^/]+\/([^/]+)\/(?:pull|issues)\/(\d+)/.exec(link);
  if (/^https?:\/\//.test(link)) return el("a", { href: link, target: "_blank", rel: "noopener noreferrer", className: "link" }, gh ? `${gh[1]}#${gh[2]}` : link.replace(/^https?:\/\//, ""));
  const ref = /^([\w.-]+)\/([\w.-]+)#(\d+)$/.exec(link);
  if (ref) return el("a", { href: `https://github.com/${ref[1]}/${ref[2]}/issues/${ref[3]}`, target: "_blank", rel: "noopener noreferrer", className: "link" }, `${ref[2]}#${ref[3]}`);
  return el("span", {}, link);
}

/** The last reason under an item; a snoozed one says until when. */
function renderMark(mark: Mark, until?: number): HTMLElement {
  const links = mark.links.flatMap((l, i) => [mark.note || i ? " · " : " ", markLink(l)]);
  const label = mark.state === "snoozed" && until ? `Snoozed until ${new Date(until).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : MARKED[mark.state];
  return el("div", { className: "mark", title: `Marked ${new Date(mark.at).toLocaleString()}` }, el("span", { className: "marked" }, `${label}:`), mark.note ? ` ${mark.note}` : undefined, ...links);
}

/** The reason field under an item's buttons: the triage goes once it says why. */
function renderAsk(item: Item, ask: { to: State; note: string }): HTMLElement {
  const { question, button } = ASK[ask.to]!;
  const input = el("input", { type: "text", className: "reason-input", "aria-label": question, placeholder: question, maxlength: 500 });
  input.value = ask.note;
  const submit = el("button", { type: "submit", className: "reason-go", disabled: !ask.note.trim() }, button);
  input.addEventListener("input", () => {
    ask.note = input.value;
    submit.disabled = !input.value.trim();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") cancelAsk();
  });
  const send = (e: Event) => {
    e.preventDefault();
    if (ask.note.trim()) void triage(item, ask.to, ask.note.trim());
  };
  const form = el(
    "form",
    { className: "reason", onsubmit: send },
    input,
    submit,
    el("button", { type: "button", className: "reason-cancel", onclick: cancelAsk }, "Cancel"),
  );
  queueMicrotask(() => input.focus());
  return form;
}

function cancelAsk() {
  asking = undefined;
  render();
}

function renderNav() {
  nav.replaceChildren(
    ...FILTERS.filter((f) => !f.agent || counts[f.state] || f.state === filter).map((f) =>
      el(
        "button",
        { type: "button", "aria-pressed": f.state === filter, onclick: () => void show(f.state) },
        f.label,
        counts[f.state] ? el("span", { className: "count" }, String(counts[f.state])) : undefined,
      ),
    ),
  );
}

function renderItem(item: Item): HTMLElement {
  const isOpen = open.has(item.id);
  const text = whole.get(item.id) ?? item.text;
  const { title, rest } = split(text);
  const cut = !whole.has(item.id) && item.size > item.text.length;
  const from = fromLine(item);
  const toggle = () => {
    if (isOpen) open.delete(item.id);
    else open.add(item.id);
    render();
  };
  return el(
    "article",
    { className: `item${isOpen ? " open" : ""}` },
    el("button", { type: "button", className: "head", "aria-expanded": isOpen, onclick: toggle }, chevron(isOpen), el("span", { className: "title" }, title), el("time", { className: "when", datetime: new Date(item.at).toISOString(), title: new Date(item.at).toLocaleString() }, when(item.at))),
    from ? el("div", { className: "from" }, from) : undefined,
    item.mark ? renderMark(item.mark, item.until) : undefined,
    isOpen && rest ? el("pre", { className: "body" }, rest) : undefined,
    isOpen && cut ? el("button", { type: "button", className: "link", onclick: () => void loadWhole(item.id) }, `Show all (${size(item.size)})`) : undefined,
    el(
      "div",
      { className: "actions" },
      ...ACTIONS.map((a) => el("button", { type: "button", "aria-pressed": item.state === a.state, onclick: () => choose(item, a.state) }, a.label)),
      failed.has(item.id) ? el("span", { className: "problem" }, failed.get(item.id)) : undefined,
    ),
    asking?.id === item.id ? renderAsk(item, asking) : undefined,
  );
}

/** A button: keep goes at once; any other state asks why first. Pressing the state it is in puts it back in New. */
function choose(item: Item, state: State) {
  const to: State = item.state === state ? "new" : state;
  if (!ASK[to]) return void triage(item, to);
  asking = asking?.id === item.id && asking.to === to ? undefined : { id: item.id, to, note: "" };
  render();
}

function render() {
  renderNav();
  if (problem) return list.replaceChildren(el("p", { className: "note" }, problem));
  if (!loaded) return list.replaceChildren();
  const empty = FILTERS.find((f) => f.state === filter)!.empty;
  list.replaceChildren(
    ...(items.length ? items.map(renderItem) : [el("p", { className: "note" }, empty)]),
    ...(next !== undefined ? [el("button", { type: "button", className: "link older", onclick: () => void older() }, "Older")] : []),
  );
}

async function load() {
  const page = await call<Page>(`/items?state=${filter}`);
  items = page.items;
  next = page.next;
  counts = page.counts;
  loaded = true;
  problem = undefined;
}

async function show(state: State) {
  filter = state;
  try {
    await load();
  } catch (e) {
    problem = errorText(e);
  }
  render();
}

async function older() {
  if (next === undefined) return;
  try {
    const page = await call<Page>(`/items?state=${filter}&before=${next}`);
    items = [...items, ...page.items];
    next = page.next;
    counts = page.counts;
  } catch (e) {
    problem = errorText(e);
  }
  render();
}

async function loadWhole(id: string) {
  try {
    whole.set(id, (await call<Item>(`/items/${encodeURIComponent(id)}`)).text);
    failed.delete(id);
  } catch (e) {
    failed.set(id, errorText(e));
  }
  render();
}

async function triage(item: Item, to: State, note?: string) {
  try {
    await call(`/items/${encodeURIComponent(item.id)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ state: to, ...(note && { note }) }) });
    failed.delete(item.id);
    if (asking?.id === item.id) asking = undefined;
    await load();
  } catch (e) {
    failed.set(item.id, errorText(e));
  }
  render();
}

async function renderPostUrl() {
  let url: string | undefined;
  let why: string | undefined;
  try {
    url = (await call<{ url: string }>("/url")).url;
  } catch (e) {
    why = errorText(e);
  }
  if (!url) return footer.replaceChildren(el("p", { className: "note" }, `No address to post to: ${why}`));
  const copy = el("button", { type: "button", className: "link" }, "Copy");
  copy.addEventListener("click", () => {
    void navigator.clipboard.writeText(url).then(
      () => (copy.textContent = "Copied"),
      () => (copy.textContent = "Select it and copy"),
    );
  });
  footer.replaceChildren(
    el("p", {}, "Agents post here (no sign-in: keep it to yourself) ", copy),
    el("code", { className: "url" }, url),
    el("p", { className: "hint" }, "harvest url <this address>, then harvest \"<text>\" or harvest - to post stdin."),
  );
}

async function start() {
  let id: string | undefined;
  try {
    id = (await appos.liveFile())?.actor;
    if (!id) id = (await appos.files.open({ kind: "Harvest" }))?.ids[0];
  } catch (e) {
    problem = `Open Harvest from appOS. (${errorText(e)})`;
    return render();
  }
  if (!id) {
    problem = "Open a Harvest file from appOS's Home.";
    return render();
  }
  try {
    worker = await appos.liveWorkers.open(id);
    await load();
  } catch (e) {
    problem = errorText(e);
  }
  render();
  void renderPostUrl();
  // New posts show when you come back to the page.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && worker) void show(filter);
  });
}

void start();
