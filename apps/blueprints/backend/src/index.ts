// Blueprints' LiveWorker (appos.actors.Blueprints): one file of blueprints, a person's philosophies and the specs of
// their software written as it is now, and the changes agents make to them (store.ts). An agent's change to a spec
// applies at once; to a philosophy or a constraint, it waits for the owner. Only the owner, in person, decides.
//
// Who the owner is "in person" (`simon` below): the platform's x-appos-roles has `owner`, with no `x-appos-via` (an
// agent's or a CLI's token: cli, mcp, git) and no `host` role (the host's own code acting for an agent: nomOS's
// `nomos blueprints`). That is a page the owner opened, in appOS or in a host's own shell (nomOS's dashboard). Every
// other caller with owner or editor is an agent, and may edit, revise, reply and withdraw, never decide.
//
//   Signed in, through appOS (the page, an agent's CLI token, a host's own calls):
//     GET  /blueprints                        { blueprints, waiting, edits }: each blueprint (no text), the open
//                                             changes, and the newest edits (the owner's feed)
//     GET  /blueprints/<id>[?version=n]       { blueprint, text, version, open, history }: open changes with how each
//                                             would land now (landing: baseText, merged or null for a conflict). A
//                                             read without a version is a use, which the gardener's schedule counts.
//     GET  /proposals[?status=&blueprint=]    newest first; open ones unless a status (or all) is named
//     GET  /proposals/<id>                    { proposal, notes, landing, diff }: diff is unified, from the text before
//                                             to the text it makes (or from its base, in conflict)
//     POST /edits { blueprint?, kind?, text, reason, by?, base? }   an agent's change (owner or editor): a spec's
//                                             applies at once, a philosophy's or a constraint's waits; a new one names
//                                             its kind
//     POST /proposals/<id>/revise { text, reason, by?, base? }      its new text: pending again, or applied again
//     POST /proposals/<id>/reply { text, by? }                      words, no new text
//     POST /proposals/<id>/withdraw { by? }
//     POST /proposals/<id>/acknowledge { revision }                 the owner in person: the next version
//     POST /proposals/<id>/reject { revision?, note? }              the owner in person
//     POST /proposals/<id>/comment { revision?, text }              the owner in person: back to its author
//     POST /blueprints/<id>/code { code }                           the code it describes (an agent)
//     POST /blueprints/<id>/garden { garden }                       the gardener's record of its last look (an agent)
//     GET  /reviews[?blueprint=]              { reviews, trust }: hunch reviews (reviews.ts), newest first, and trust per
//                                             principle over its last reviews
//     GET  /reviews/<id>                      { review, answers, misses, principles }: principles are the philosophy's
//     POST /reviews { subject, philosophy, summary, hunches, needsSimon?, by? }   an agent files its review
//     POST /reviews/<id>/answer { hunch, agree, note? }              the owner in person: agree or disagree with a verdict
//     POST /reviews/<id>/miss { text, principle? }                  the owner in person: a hunch the review missed
//     GET  /changes?after=<seq>&limit=        { changes, head }: what happened, in order, for a host that tells its
//                                             person (nomOS: blueprints.proposed, .decided, .reviewed and
//                                             .review-answered on nom's stream)
//   An agent names itself with `by`; without it, how it came ("an agent").
//   Through appOS, for agents: the file's address + /mcp (mcp.ts, the platform hands it to onMcp), which the manifest
//   declares (appos.mcp).
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import { blueprintsMcp } from "./mcp";
import { Refusal, STATUSES, Store, byOf, isEdit, titleOf, type Change, type Proposal, type Status } from "./store";
import { unified } from "./diff";
import { Reviews, principleKey, principlesOf } from "./reviews";

interface Env {
  appos: {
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

export function whoOf(headers: Headers): Who | undefined {
  const user = headers.get("x-appos-user");
  if (!user) return undefined;
  const roles = (headers.get("x-appos-roles") ?? "").split(",").map((r) => r.trim()).filter(Boolean);
  const via = headers.get("x-appos-via")?.trim() || (roles.includes("host") ? "host" : "");
  return { user, roles, simon: roles.includes("owner") && !roles.includes("host") && !via, writer: roles.includes("owner") || roles.includes("editor"), via: via || "page" };
}

const proposalPath = /^\/proposals\/(\d{1,12})(?:\/(revise|reply|withdraw|acknowledge|reject|comment))?$/;
const blueprintPath = /^\/blueprints\/([a-z0-9][a-z0-9-]{0,39})(?:\/(code|garden))?$/;
const reviewPath = /^\/reviews\/(\d{1,12})(?:\/(answer|miss))?$/;

export class Blueprints extends DurableObject<Env> {
  #store: Store;
  #reviews: Reviews;
  #changed = new Set<(change: Change) => void>();
  #mcp: ((request: Request) => Promise<Response>) | undefined;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    this.#store = new Store(
      (query, ...bindings) => sql.exec(query, ...bindings).toArray(),
      (change) => {
        for (const l of this.#changed) l(change);
      },
    );
    this.#reviews = new Reviews(this.#store);
  }

  /** The file's name in appOS's Open sheet. */
  title() {
    return "Blueprints";
  }

  /** The file's MCP server (mcp.ts): the platform's /mcp, with who calls. Built on its first request. */
  onMcp(request: Request): Promise<Response> {
    this.#mcp ??= blueprintsMcp(
      {
        store: this.#store,
        onChange: (listener) => {
          this.#changed.add(listener);
          return () => void this.#changed.delete(listener);
        },
        view: (p) => this.#view(p),
      },
      this.env,
    );
    return this.#mcp(request);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const who = whoOf(request.headers);
    if (!who) return fail(401, "signed-out", "Sign in through appOS.");
    try {
      return await this.#route(request, url, path, who);
    } catch (e) {
      if (e instanceof Refusal) return fail(e.status, e.code, e.message);
      throw e;
    }
  }

  async #route(request: Request, url: URL, path: string, who: Who): Promise<Response> {
    const store = this.#store;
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

    if (path === "/blueprints" && method === "GET") return json({ blueprints: store.list(), waiting: store.proposals({ status: "open" }).map(summary), edits: store.edits().map(summary) });
    if (path === "/changes" && method === "GET") {
      const after = Number(url.searchParams.get("after") ?? 0);
      const limit = Number(url.searchParams.get("limit") ?? 100);
      return json(store.changes(Number.isSafeInteger(after) && after >= 0 ? after : 0, Number.isSafeInteger(limit) ? limit : 100));
    }
    if (path === "/proposals" && method === "GET") {
      const s = url.searchParams.get("status") ?? "open";
      if (s !== "open" && s !== "all" && !(STATUSES as readonly string[]).includes(s)) return fail(400, "bad-status", `status is open, all or one of ${STATUSES.join(", ")}.`);
      return json({ proposals: store.proposals({ status: s as Status, blueprint: url.searchParams.get("blueprint") ?? undefined }).map(summary) });
    }
    if (path === "/reviews" && method === "GET") {
      const blueprint = url.searchParams.get("blueprint") ?? undefined;
      return json({ reviews: this.#reviews.list(blueprint), trust: this.#reviews.trust(blueprint) });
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
      if (!rp[2]) {
        if (method !== "GET") return fail(405, "method", "GET.");
        const review = this.#reviews.get(id);
        if (!review) return fail(404, "not-found", "No such review.");
        return json({ review, answers: this.#reviews.answers(id), misses: this.#reviews.misses(id), principles: this.#principles(review.philosophy.blueprint, review.philosophy.proposal, review.hunches.map((h) => h.principle)) });
      }
      if (method !== "POST") return fail(405, "method", "POST.");
      simon();
      const b = await body();
      const name = await this.#ownerName(who.user);
      if (rp[2] === "answer") return json(this.#reviews.answer(id, { hunch: b.hunch, agree: b.agree, note: b.note, by: name }));
      return json({ miss: this.#reviews.miss(id, { text: b.text, principle: b.principle, by: name }) }, 201);
    }
    if (path === "/edits" && method === "POST") {
      writer();
      const b = await body();
      const p = store.edit({ blueprint: b.blueprint, kind: b.kind, text: b.text, reason: b.reason, base: b.base, by: by(b), via: who.via });
      return json({ proposal: summary(p) }, 201);
    }

    const bp = blueprintPath.exec(path);
    if (bp) {
      const id = bp[1]!;
      if (bp[2]) {
        if (method !== "POST") return fail(405, "method", "POST.");
        writer();
        if (who.simon) return fail(403, "agents-only", "Agents keep these: the code it describes, and the gardener's record.");
        const b = await body();
        return json(bp[2] === "code" ? { code: store.setCode(id, b.code) } : { garden: store.setGarden(id, b.garden) });
      }
      if (method !== "GET") return fail(405, "method", "GET.");
      const blueprint = store.get(id);
      if (!blueprint) {
        // A blueprint that waits for its first version: only its proposals.
        const open = store.proposals({ status: "open", blueprint: id });
        if (!open.length) return fail(404, "not-found", `No blueprint ${id}.`);
        return json({ blueprint: null, id, open: open.map((p) => this.#view(p)), history: [] });
      }
      const v = url.searchParams.get("version");
      const version = v === null ? blueprint.version : Number(v);
      const text = store.versionText(id, version);
      if (text === undefined || version < 1) return fail(404, "no-version", `${id} has versions 1 to ${blueprint.version}.`);
      if (v === null) store.read(id);
      const { garden: _garden, ...rest } = blueprint;
      return json({
        blueprint: { ...rest, text: undefined },
        id,
        version,
        text,
        ...(version > 1 && { previous: store.versionText(id, version - 1) }),
        open: store.proposals({ status: "open", blueprint: id }).map((p) => this.#view(p)),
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
        return p ? json(this.#view(p)) : fail(404, "not-found", "No such proposal.");
      }
      if (method !== "POST") return fail(405, "method", "POST.");
      const b = await body();
      if (action === "revise" || action === "reply" || action === "withdraw") {
        writer();
        if (action === "revise") return json({ proposal: summary(store.revise(id, { text: b.text, reason: b.reason, base: b.base, by: by(b) })) });
        if (action === "reply") return json({ note: store.reply(id, { text: b.text, by: by(b) }) });
        return json({ proposal: summary(store.withdraw(id, by(b))) });
      }
      simon();
      const name = await this.#ownerName(who.user);
      if (action === "acknowledge") {
        const { proposal, version } = store.acknowledge(id, b.revision, name);
        return json({ proposal: summary(proposal), version });
      }
      if (action === "reject") return json({ proposal: summary(store.reject(id, { revision: b.revision, note: b.note, by: name })) });
      return json({ proposal: summary(store.comment(id, { revision: b.revision, text: b.text, by: name })) });
    }
    return fail(404, "not-found", "Not found.");
  }

  /** A change with its conversation, how a proposal would land now (store.ts landing), and its unified diff. */
  #view(p: Proposal) {
    const landing = this.#store.landing(p);
    const open = (p.status === "pending" || p.status === "returned") && !isEdit(p);
    // An edit, or an acknowledged proposal: what it changed. Rejected or withdrawn: what it proposed, against its base.
    // A proposal that waits: what acknowledging it now would change (or, in conflict, what it proposed against its base).
    const diff = p.version
      ? unified(this.#store.versionText(p.blueprint, p.version - 1) ?? "", this.#store.versionText(p.blueprint, p.version) ?? p.text)
      : !open || landing.merged === null
        ? unified(landing.baseText, p.text)
        : unified(landing.currentText, landing.merged);
    return { proposal: p, notes: this.#store.notes(p.id), landing: open ? landing : undefined, conflict: open && landing.merged === null, diff };
  }

  /**
   * What a miss can name: the philosophy's principles as it is now (or the pending proposal the review read, before its
   * first version), then the ones the review's hunches named.
   */
  #principles(blueprint: string, proposal: number | undefined, used: string[]): string[] {
    const text = this.#store.get(blueprint)?.text ?? (proposal ? this.#store.proposal(proposal)?.text : undefined) ?? "";
    const out = principlesOf(text);
    for (const p of used) if (!out.some((q) => principleKey(q) === principleKey(p))) out.push(p);
    return out;
  }

  /** The owner's name as their account has it, for history ("acknowledged by …"). */
  async #ownerName(user: string): Promise<string> {
    try {
      const me = (await this.env.appos.profiles?.())?.find((p) => p.id === user);
      if (me?.name) return me.name.slice(0, 60);
    } catch {
      // A host without profiles.
    }
    return "the owner";
  }
}

/** A proposal without its text: what lists carry, with the title its text gives. */
export const summary = ({ text, ...p }: Proposal) => ({ ...p, title: titleOf(text) ?? p.blueprint });
