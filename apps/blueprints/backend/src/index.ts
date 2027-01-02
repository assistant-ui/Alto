// Blueprints' LiveWorker (alto.actors.Blueprints): one file of blueprints, a person's philosophies and the specs of
// their software written as it is now, each with its constraints, and the changes agents make to them. An
// agent's change to a spec applies at once, and the owner looks at it; to a philosophy or a constraint, or a removal, it
// waits for him. Only the owner, in person, decides.
//
// Who the owner is "in person" (`simon` below): the platform's caller has the role `owner`, with no `via` (an
// agent's or a CLI's token: cli, mcp, git) and no `host` role (the host's own code acting for an agent: nomOS's
// `nomos blueprints`). That is a page the owner opened, in Alto or in a host's own shell (nomOS's dashboard). Every
// other caller with owner or editor is an agent, and may edit, propose, revise, reply and withdraw, never decide.
//
//   Signed in, through Alto (the page, an agent's CLI token, a host's own calls):
//     GET  /blueprints                        { blueprints, waiting, waitingCount, waitingMore, back, backMore, removed }: each
//                                             blueprint (no text); what waits for the owner, the oldest 200 (proposals,
//                                             and edits he hasn't looked at); what went back to its author with his
//                                             comment, the newest 100; the removed ones. waitingMore, backMore: whether
//                                             there are others
//     GET  /blueprints/<id>[?version=n]       { blueprint, text, version, constraints, open, waiting, waitingMore, history }:
//                                             open changes with how each would land now (landing: baseText, merged or
//                                             null for a conflict); waiting, waitingMore: as above, of this one. The owner's or an editor's read without a version is a
//                                             use, which the gardener's schedule counts.
//     GET  /proposals[?status=&blueprint=]    { proposals, more }: the newest 100; open ones unless a status (or all) is
//                                             named. more: whether there are older ones
//     GET  /proposals/<id>[?look]             { proposal, notes, landing, diff, seen, since? }: diff is unified, from the
//                                             text before to the text it makes (or from its base, in conflict); seen,
//                                             the revision the owner last looked at; since, a proposal's diff from that
//                                             revision to this one. With look, an applied edit opens the whole document diff,
//                                             with the notes of every edit in it that has a comment or a reply.
//     GET  /constraints[?blueprint=]          { constraints }: each blueprint's constraints
//     POST /edits { blueprint?, kind?, text, reason, by?, base? }   an agent's change (owner or editor), base: the version it
//                                             was written from, needed for a blueprint that is there: a spec's
//                                             applies at once, a philosophy's waits; a new one names its kind
//     POST /constraints { blueprint, id?, text?, remove?, was?, attempt?, reason?, by? }   a constraint made, changed or removed:
//                                             the owner in person's at once, an agent's a proposal (with a reason);
//                                             was: the rule as read, refused (409) once it changed; attempt: the
//                                             page's id for one try to add one, which adds it once however often it's sent
//     POST /blueprints/<id>/remove { version?, reason?, by? }       the owner in person's at once, an agent's a proposal;
//                                             version: the one read, refused (409) once a newer one came in
//     POST /blueprints/<id>/restore { from?, current? }               restore a version or bring back a removed blueprint
//     POST /blueprints/<id>/look { noLook, reason }                 specs only: the owner in person, or the owner's host to set it, not to end it
//     POST /proposals/<id>/revise { text, reason, by?, base? }      its new text: pending again, or applied again
//     POST /proposals/<id>/reply { text, by? }                      words, no new text
//     POST /proposals/<id>/withdraw { by? }
//     POST /proposals/<id>/acknowledge { revision, current?, through? }  a proposal takes effect, an
//                                                                   edit closes the group through the version and notes shown
//     POST /proposals/<id>/reject { revision?, note? }              the owner in person
//     POST /proposals/<id>/comment { revision?, text }              the owner in person: back to its author
//     POST /blueprints/<id>/code { code }                           the code it describes (an agent)
//     POST /blueprints/<id>/garden { garden }                       the gardener's record of its last look (an agent)
//     GET  /reviews[?blueprint=]              { reviews, more, trust }: the newest 200 hunch reviews, whether there
//                                             are older ones, and trust per principle over its last reviews
//     GET  /reviews/<id>                      { review, answers, misses, principles }: principles are the philosophy's
//     POST /reviews { subject, philosophy, summary, hunches, needsSimon?, by? }   an agent files its review
//     POST /reviews/<id>/answer { hunch, agree, note?, was? }        the owner in person: agree or disagree with a verdict;
//                                             was: the answer as read ({ agree, note? }), refused (409) once it changed
//     POST /reviews/<id>/miss { text, principle? }                  the owner in person: a hunch the review missed
//     POST /reviews/<id>/miss/<m>/remove                            the owner in person: takes miss m (m1, m2, …) back
//     GET  /changes?after=<seq>&limit=        { changes, head }: what happened, in order, for a host that tells its
//                                             person (nomOS: blueprints.proposed, .decided, .reviewed and
//                                             .review-answered on nom's stream)
//     /sw/ws                                  the file's state for the page ({ head }), over Statewire
//   An agent names itself with `by`; without it, how it came ("an agent").
//   Through Alto, for agents: the file's address + /mcp (the platform hands it to onMcp), which the manifest
//   declares (alto.mcp).
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import { canWrite, fileEvents, type FileEvents } from "@alto-os/sdk/statewire";
import { blueprintsHost, callerNow, eventOf, forAgent } from "./mcp";
import { STATUSES, type Change, type Proposal, type Sql, type Status } from "./schema";
import { Proposals } from "./proposals";
import { Store, seenOf } from "./store";
import { ID, Refusal, byOf, ruleText, titleOf } from "./validate";
import { unified } from "./diff";
import { Reviews } from "./reviews";
import { UNWRITTEN } from "./reviews-schema";
import { lineOf, principleKey } from "./reviews-validate";
import { notSaved } from "../../../shared/whole-commands";

interface Env {
  alto: {
    /** The verified caller (the runtime reads the platform's x-alto-* stamp): undefined for nobody. */
    caller(): { user?: string; roles: string[]; via?: string } | undefined;
    profiles?(): Promise<{ id: string; role: string; name?: string }[]>;
  };
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const fail = (status: number, code: string, message: string) => json({ error: code, message }, status);

/** Who calls, as the platform stamped it. */
export interface Who {
  user: string;
  roles: string[];
  /** The owner in person: a page they opened, not an agent on their behalf. */
  simon: boolean;
  /** owner or editor (an agent of either may edit). */
  writer: boolean;
  /** How an agent came: a token's via, the host's own call, or "page". */
  via: string;
}

function whoOf(caller: ReturnType<Env["alto"]["caller"]>): Who | undefined {
  const user = caller?.user;
  if (!user) return undefined;
  const roles = caller.roles;
  const via = caller.via?.trim() || (roles.includes("host") ? "host" : "");
  return { user, roles, simon: roles.includes("owner") && !roles.includes("host") && !via, writer: canWrite(roles), via: via || "page" };
}

const proposalPath = /^\/proposals\/(\d{1,12})(?:\/(revise|reply|withdraw|acknowledge|reject|comment))?$/;
const blueprintPath = new RegExp(`^/blueprints/(${ID.source.slice(1, -1)})(?:/(code|garden|remove|restore|look))?$`);
const reviewPath = /^\/reviews\/(\d{1,12})(?:\/(answer|miss)|\/miss\/(m\d{1,6})\/remove)?$/;

export class Blueprints extends DurableObject<Env> {
  #store: Store;
  #proposals: Proposals;
  #reviews: Reviews;
  #changed = new Set<(change: Change) => void>();
  /** The file's MCP events: each change raises its own (eventOf), told by the host once it is up, kept before. */
  #events: FileEvents;
  #host: ((request: Request) => Promise<Response>) | undefined;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    this.#events = fileEvents(sql);
    const run: Sql = (query, ...bindings) => sql.exec(query, ...bindings).toArray();
    this.#store = new Store(run, (change) => void (this.#untold ? this.#untold.push(change) : this.#tell(change)));
    // A method of these writes several rows: all of them, or none where the file has no room for one.
    const whole = <T extends object>(of: T): T =>
      new Proxy(of, {
        get: (_, name) => {
          const method = Reflect.get(of, name) as (...args: unknown[]) => unknown;
          return (...args: unknown[]) => this.#whole(() => method.apply(of, args));
        },
      });
    this.#proposals = whole(new Proposals(this.#store, run));
    this.#reviews = whole(new Reviews(this.#store, run));
  }

  #tell(change: Change): void {
    const event = eventOf(change);
    if (event) this.#events.emit(event, forAgent(change) as unknown as Record<string, unknown>, callerNow());
    for (const l of this.#changed) l(change);
  }

  /** What `#whole` has recorded so far: nobody hears of it before it is kept. */
  #untold: Change[] | undefined;
  #whole<T>(work: () => T): T {
    if (this.#untold) return work();
    const untold: Change[] = (this.#untold = []);
    let out: T;
    try {
      out = this.ctx.storage.transactionSync(work);
    } finally {
      this.#untold = undefined;
    }
    for (const change of untold) {
      try {
        this.#tell(change);
      } catch (e) {
        console.error("blueprints: telling of a change failed", e);
      }
    }
    return out;
  }

  /** The file's name in Alto's Open sheet. */
  title() {
    return "Blueprints";
  }

  /** The file's Statewire host: its MCP server for the platform's /mcp, and the page's state at /sw. */
  #statewire(request: Request): Promise<Response> {
    this.#host ??= blueprintsHost(
      {
        store: this.#store,
        proposals: this.#proposals,
        events: this.#events,
        onChange: (listener) => {
          this.#changed.add(listener);
          return () => void this.#changed.delete(listener);
        },
        view: (p) => this.#view(p),
        reviews: this.#reviews,
        review: (id) => this.#review(id),
      },
      this.env,
      this.ctx.storage.sql,
    );
    return this.#host(request);
  }

  /** The file's MCP server: the platform's /mcp, with who calls. */
  onMcp(request: Request): Promise<Response> {
    return this.#statewire(request);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const who = whoOf(this.env.alto.caller());
    if (!who) return fail(401, "signed-out", "Sign in through Alto.");
    if (path.startsWith("/sw/")) return this.#statewire(request);
    try {
      return await this.#route(request, url, path, who);
    } catch (e) {
      if (e instanceof Refusal) return fail(e.status, e.code, e.message);
      const full = notSaved(e);
      if (full) return fail(507, "storage-full", full.message);
      throw e;
    }
  }

  async #route(request: Request, url: URL, path: string, who: Who): Promise<Response> {
    const store = this.#store;
    const proposals = this.#proposals;
    const method = request.method;
    const body = async () => {
      const b = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      if (!b || typeof b !== "object" || Array.isArray(b)) throw new Refusal(400, "bad-body", "Send a JSON object.");
      return b;
    };
    const by = (b: Record<string, unknown>) => byOf(b.by, who.via === "page" ? "you" : "an agent");
    const writer = () => {
      if (!who.writer) throw new Refusal(403, "forbidden", "Only the file's owner and editors change blueprints here.");
    };
    const simon = () => {
      if (!who.simon) throw new Refusal(403, "owner-only", "Only the owner decides, on the page: agents edit and propose, and never acknowledge.");
    };

    const summary = (p: Proposal) => this.#summary(p);
    if (path === "/blueprints" && method === "GET") {
      const waiting = store.waiting();
      const back = store.proposals({ status: "returned" });
      return json({ blueprints: store.list(), waiting: waiting.rows.map(summary), waitingCount: waiting.total, waitingMore: waiting.more, back: back.rows.map(summary), backMore: back.more, removed: store.removed() });
    }
    if (path === "/constraints" && method === "GET") return json({ constraints: store.constraints(url.searchParams.get("blueprint") ?? undefined) });
    if (path === "/constraints" && method === "POST") {
      writer();
      const b = await body();
      const r = proposals.constrain({ blueprint: b.blueprint, id: b.id, text: b.text, remove: b.remove, was: b.was, attempt: b.attempt, reason: b.reason, by: who.simon ? await this.#ownerName(who.user) : by(b), via: who.via, owner: who.simon });
      return r.proposal ? json({ proposal: summary(r.proposal) }, 201) : json({ constraint: r.constraint ?? null });
    }
    if (path === "/changes" && method === "GET") {
      const after = Number(url.searchParams.get("after") ?? 0);
      const limit = Number(url.searchParams.get("limit") ?? 100);
      return json(store.changes(Number.isSafeInteger(after) && after >= 0 ? after : 0, Number.isSafeInteger(limit) ? limit : 100));
    }
    if (path === "/proposals" && method === "GET") {
      const s = url.searchParams.get("status") ?? "open";
      if (s !== "open" && s !== "all" && !(STATUSES as readonly string[]).includes(s)) return fail(400, "bad-status", `status is open, all or one of ${STATUSES.join(", ")}.`);
      const { rows, more } = store.proposals({ status: s as Status, blueprint: url.searchParams.get("blueprint") ?? undefined });
      return json({ proposals: rows.map(summary), more });
    }
    if (path === "/reviews" && method === "GET") {
      const blueprint = url.searchParams.get("blueprint") ?? undefined;
      return json({ ...this.#reviews.list(blueprint), trust: this.#reviews.trust(blueprint) });
    }
    if (path === "/reviews" && method === "POST") {
      writer();
      const b = await body();
      const review = this.#reviews.file(b, by(b), who.via);
      return json({ review }, 201);
    }
    const rp = reviewPath.exec(path);
    if (rp) {
      const id = Number(rp[1]);
      if (!rp[2] && !rp[3]) {
        if (method !== "GET") return fail(405, "method", "GET.");
        const review = this.#review(id);
        return review ? json(review) : fail(404, "not-found", "No such review.");
      }
      if (method !== "POST") return fail(405, "method", "POST.");
      simon();
      const name = await this.#ownerName(who.user);
      if (rp[3]) return json({ removed: this.#reviews.unmiss(id, rp[3], name) });
      const b = await body();
      if (rp[2] === "answer") return json(this.#reviews.answer(id, { hunch: b.hunch, agree: b.agree, note: b.note, was: b.was, by: name }));
      return json({ miss: this.#reviews.miss(id, { text: b.text, principle: b.principle, by: name }) }, 201);
    }
    if (path === "/edits" && method === "POST") {
      writer();
      const b = await body();
      const p = proposals.edit({ blueprint: b.blueprint, kind: b.kind, text: b.text, reason: b.reason, base: b.base, by: by(b), via: who.via });
      return json({ proposal: summary(p) }, 201);
    }

    const bp = blueprintPath.exec(path);
    if (bp) {
      const id = bp[1]!;
      if (bp[2] === "remove") {
        if (method !== "POST") return fail(405, "method", "POST.");
        writer();
        const b = await body();
        const r = proposals.remove(id, { version: b.version, reason: b.reason, by: who.simon ? await this.#ownerName(who.user) : by(b), via: who.via, owner: who.simon });
        return r.proposal ? json({ proposal: summary(r.proposal) }, 201) : json({ version: r.version });
      }
      if (bp[2] === "restore" || bp[2] === "look") {
        if (method !== "POST") return fail(405, "method", "POST.");
        const b: Record<string, unknown> = request.body ? await body() : {};
        if (bp[2] === "look" && who.roles.includes("owner") && who.roles.includes("host"))
          return json(proposals.setNoLook(id, b.noLook, b.reason, "agent", "the host"));
        simon();
        const name = await this.#ownerName(who.user);
        if (bp[2] === "look") return json(proposals.setNoLook(id, b.noLook, b.reason, "owner", name));
        return json(this.#whole(() => store.restore(id, name, b.from, b.current)));
      }
      if (bp[2]) {
        if (method !== "POST") return fail(405, "method", "POST.");
        writer();
        if (who.simon) return fail(403, "agents-only", "Agents keep these: the code it describes, and the gardener's record.");
        const b = await body();
        return json(bp[2] === "code" ? { code: store.setCode(id, b.code) } : { garden: store.setGarden(id, b.garden) });
      }
      if (method !== "GET") return fail(405, "method", "GET.");
      const blueprint = store.get(id);
      const { rows, more: waitingMore } = store.waiting(id);
      const waiting = rows.map(summary);
      if (!blueprint) {
        // A blueprint that waits for its first version: only its proposals.
        const open = store.proposals({ status: "open", blueprint: id }).rows;
        if (!open.length) return fail(404, "not-found", `No blueprint ${id}.`);
        return json({ blueprint: null, id, constraints: [], open: open.map((p) => this.#view(p)), waiting, waitingMore, history: [] });
      }
      const v = url.searchParams.get("version");
      const version = v === null ? blueprint.version : Number(v);
      const text = store.versionText(id, version);
      if (text === undefined || version < 1) return fail(404, "no-version", `${id} has versions 1 to ${blueprint.version}.`);
      // Only the owner's and editors' reads (theirs or their agents') count: a viewer's would steer the gardener.
      if (v === null && who.writer) store.read(id);
      const { garden: _garden, ...rest } = blueprint;
      return json({
        blueprint: { ...rest, text: undefined },
        id,
        version,
        text,
        ...(v !== null && version > 1 && { previous: store.versionText(id, version - 1) }),
        ...(!blueprint.text && { removed: true }),
        constraints: store.constraints(id),
        open: store.proposals({ status: "open", blueprint: id }).rows.map((p) => this.#view(p)),
        waiting,
        waitingMore,
        history: store.history(id),
        reviews: this.#reviews.countFor(id),
        ...(blueprint.garden && { garden: blueprint.garden }),
      });
    }

    const pp = proposalPath.exec(path);
    if (pp) {
      const id = Number(pp[1]);
      const action = pp[2];
      if (!action) {
        if (method !== "GET") return fail(405, "method", "GET.");
        const p = store.proposal(id);
        if (p?.edit && p.status === "applied" && url.searchParams.has("look"))
          return json({ proposal: p, seen: 0, conflict: false, ...store.look(p.blueprint) });
        return p ? json(this.#view(p)) : fail(404, "not-found", "No such proposal.");
      }
      if (method !== "POST") return fail(405, "method", "POST.");
      const b = await body();
      if (action === "revise" || action === "reply" || action === "withdraw") {
        writer();
        if (action === "revise") return json({ proposal: summary(proposals.revise(id, { text: b.text, reason: b.reason, base: b.base, by: by(b) })) });
        if (action === "reply") return json({ note: proposals.reply(id, { text: b.text, by: by(b) }) });
        return json({ proposal: summary(proposals.withdraw(id, by(b))) });
      }
      simon();
      const name = await this.#ownerName(who.user);
      if (action === "acknowledge") {
        const { proposal, version, constraint } = proposals.acknowledge(id, b.revision, name, { current: b.current, rule: b.rule, through: b.through });
        return json({ proposal: summary(proposal), ...(version !== undefined && { version }), ...(constraint && { constraint }) });
      }
      if (action === "reject") return json({ proposal: summary(proposals.reject(id, { revision: b.revision, note: b.note, by: name })) });
      return json({ proposal: summary(proposals.comment(id, { revision: b.revision, text: b.text, by: name })) });
    }
    return fail(404, "not-found", "Not found.");
  }

  /**
   * A change with its conversation, how a proposal would land now (landing), its unified diff, the revision
   * the owner last looked at (seen) and, for a proposal revised since, its diff from that revision (since).
   */
  #view(p: Proposal) {
    const store = this.#store;
    const landing = store.landing(p);
    const notes = store.notes(p.id);
    const open = (p.status === "pending" || p.status === "returned") && !p.edit;
    const of = (text: string) => (p.kind === "constraint" ? ruleText(text) : text);
    // An edit, or an acknowledged proposal: what it changed (an edit's newest revision: only its own). Rejected or
    // withdrawn: what it proposed, against its base. A proposal that waits: what acknowledging it now would change (or,
    // in conflict, what it proposed against its base). A constraint's: its rule's words.
    const diff =
      p.version && p.kind !== "constraint"
        ? unified(store.versionText(p.blueprint, p.version - 1) ?? "", store.versionText(p.blueprint, p.version) ?? p.text)
        : !open || landing.merged === null
          ? unified(p.kind === "constraint" ? ruleText(p.was ?? "") : landing.baseText, of(p.text))
          : unified(landing.currentText, landing.merged);
    const seen = seenOf(notes);
    const before = open && seen > 0 && seen < p.revision ? store.revisionText(p.id, seen) : undefined;
    return { proposal: p, notes, landing: open ? landing : undefined, conflict: open && landing.merged === null, diff, seen, ...(before !== undefined && { since: unified(of(before), of(p.text)) }) };
  }

  /**
   * A change without its text, as lists carry it: with its blueprint's title (a text's own, once it names one), a
   * constraint's rule, and whether it removes (the blueprint, or the constraint it names).
   */
  #summary({ text, ...p }: Proposal) {
    const title = (p.kind !== "constraint" && titleOf(text)) || this.#store.get(p.blueprint)?.title || p.blueprint;
    return { ...p, title, ...(p.kind === "constraint" && text && { rule: text }), ...(!text && { removal: true as const }) };
  }

  /** A review with the owner's answers and misses, and the principles a miss can name (GET /reviews/<id>, read_review). */
  #review(id: number) {
    const review = this.#reviews.get(id);
    if (!review) return undefined;
    return { review, answers: this.#reviews.answers(id), misses: this.#reviews.misses(id), principles: this.#principles(review.philosophy.blueprint, review.philosophy.proposal, review.hunches.map((h) => h.restsOn ?? h.principle).filter((p) => principleKey(p) !== UNWRITTEN)) };
  }

  /**
   * What a miss can name: the philosophy's principles as it is now (or the pending proposal the review read, before its
   * first version), then the names the review's hunches used that open none of them.
   */
  #principles(blueprint: string, proposal: number | undefined, used: string[]): string[] {
    const lines = this.#reviews.principles(blueprint, proposal);
    const out = [...lines];
    for (const p of used) if (!lineOf(p, lines) && !out.some((q) => principleKey(q) === principleKey(p))) out.push(p);
    return out;
  }

  /** The owner's name as their account has it, for history ("acknowledged by …"). */
  async #ownerName(user: string): Promise<string> {
    try {
      const me = (await this.env.alto.profiles?.())?.find((p) => p.id === user);
      if (me?.name) return me.name.slice(0, 60);
    } catch {
      // A host without profiles.
    }
    return "the owner";
  }
}
