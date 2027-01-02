// Each proposal change is one synchronous turn, including the writes of a schema upgrade.
import { notDone } from "alto-ui/as-seen";
import { merge3 } from "./diff";
import { KINDS, initSchema, proposalOf, type Blueprint, type Change, type Constraint, type Kind, type Note, type Of, type Proposal, type Sql } from "./schema";
import type { Store } from "./store";
import { ID, idOf, noteOf, reasonOf, refuse, ruleOf, textOf, titleOf } from "./validate";

/** Technical caps, so a runaway agent can't fill the file. A blueprint is meant to be short; this is far past that. */
const MAX_BLUEPRINTS = 500;
/** Open proposals (pending or returned) per blueprint. */
const MAX_OPEN = 20;
const MAX_CONSTRAINTS = 50;

/** Why a new text for a blueprint that is there is refused where it names no version: with the text there is, or to be read. */
const noBase = (bp: Blueprint): string =>
  notDone({ what: bp.id, named: undefined, now: bp.version, by: "version", text: bp.text, why: `${bp.id} is there already, and this names no version it was written from (base).` });

export class Proposals {
  readonly #store: Store;
  readonly #sql: Sql;

  constructor(store: Store, sql: Sql) {
    this.#store = store;
    this.#sql = sql;
    initSchema(sql, (proposal, text, _reason, now) => {
      this.#applyEdit(proposal, text, proposal.by, "edited", now);
    });
  }

  /**
   * An agent's change: a whole text, a reason and who, written against `base`, the version it read: needed for
   * a blueprint that is there, or a line that somebody changed since would go unread (alto-ui/as-seen). A
   * spec's applies at once as its next version (merged onto a newer version when they don't touch the same lines); a
   * philosophy's waits for the owner as a proposal. A new blueprint names its kind.
   */
  edit(o: { blueprint?: unknown; kind?: unknown; text: unknown; reason: unknown; by: string; via: string; base?: unknown }): Proposal {
    const now = Date.now();
    const text = textOf(o.text);
    const reason = reasonOf(o.reason);
    const title = titleOf(text) ?? refuse(400, "no-title", 'A blueprint starts with its title, a "# " line.');
    const id = typeof o.blueprint === "string" && o.blueprint.trim() ? o.blueprint.trim().toLowerCase() : idOf(title) || (o.base ? "" : this.#numbered(title));
    if (!ID.test(id)) refuse(400, "bad-id", "A blueprint's id is lowercase letters, digits and dashes, up to 40 (harvest, alto-cloud).");
    const bp = this.#store.get(id);
    // An id made from a new title that another blueprint has (long titles cut at 40, punctuation dropped): never an edit of it.
    if (bp && !(typeof o.blueprint === "string" && o.blueprint.trim()) && (titleOf(bp.text) ?? bp.title) !== title) refuse(409, "id-taken", `${id} is "${bp.title}", another blueprint. To edit it, name it (blueprint: ${id}); for a new one, give it an id of its own.`);
    if (bp && !bp.text) refuse(409, "removed", `${id} was removed in version ${bp.version}, and its versions stay in its history. Simon can restore it there; a new blueprint takes another id.`);
    if (o.kind !== undefined && o.kind !== null && !(KINDS as readonly unknown[]).includes(o.kind)) refuse(400, "bad-kind", `kind is ${KINDS.join(" or ")}.`);
    const kind = bp?.kind ?? (o.kind as Kind | undefined) ?? refuse(400, "no-kind", `${id} is a new blueprint: say its kind, philosophy (only the owner changes it) or spec (agents edit it).`);
    if (bp && o.kind != null && o.kind !== bp.kind) refuse(400, "bad-kind", `${id} is a ${bp.kind}; an edit doesn't change its kind.`);
    if (bp && (o.base === undefined || o.base === null)) refuse(409, "no-base", noBase(bp));
    const base = Number(o.base ?? 0);
    if (!bp && base !== 0) refuse(404, "not-found", `There is no blueprint ${id} yet: send it whole, with base 0.`);
    if (!Number.isSafeInteger(base) || base < 0 || base > (bp?.version ?? 0)) refuse(400, "bad-base", `base is the version of ${id} you wrote this from, as you read it with its text.`);
    if (!bp && this.#store.count() >= MAX_BLUEPRINTS) refuse(507, "full", `This file holds at most ${MAX_BLUEPRINTS} blueprints.`);
    const baseText = this.#store.versionText(id, base);
    if (baseText === text) refuse(400, "no-change", `That is ${id} as it is${base ? ` in version ${base}` : ""}: nothing would change.`);
    if (kind === "spec") {
      const current = bp?.text ?? "";
      const merged = !bp || base === bp.version ? text : merge3(baseText ?? "", current, text);
      if (merged === null) refuse(409, "conflict", `This was written against version ${base}, and a newer version changed the same lines. Read it again, then edit against the version you read.`);
      if (merged === current) refuse(400, "no-change", `${id} already says that: nothing would change.`);
      this.#store.room("proposals");
      const [row] = this.#sql(
        `INSERT INTO proposals (blueprint, kind, edit, base, text, reason, by, via, status, revision, created, updated) VALUES (?, ?, 1, ?, ?, ?, ?, ?, 'applied', 1, ?, ?) RETURNING *`,
        id,
        kind,
        bp?.version ?? 0,
        merged,
        reason,
        o.by,
        o.via,
        now,
        now,
      );
      return this.#applyEdit(proposalOf(row!), merged as string, o.by, "edited", now, title);
    }
    return this.#propose({ blueprint: id, kind, base, text, reason, by: o.by, via: o.via }, { title }, now);
  }

  /** The id of a new blueprint whose title leaves none (결제): blueprint, then blueprint-2. The one that title has already, also in an open proposal. */
  #numbered(title: string): string {
    for (let n = 1; ; n++) {
      const id = n === 1 ? "blueprint" : `blueprint-${n}`;
      const bp = this.#store.get(id);
      const text = bp?.text || this.#sql(`SELECT text FROM proposals WHERE blueprint = ? AND status IN ('pending', 'returned') AND kind != 'constraint' AND text != ''`, id)[0]?.text;
      const has = titleOf(String(text ?? "")) ?? bp?.title;
      if (!has || has === title) return id;
    }
  }

  /**
   * Its author's new text, after the owner's comment (or, for a proposal, before he got to it). A proposal waits for
   * him again; a returned edit applies at once as the next version. A constraint's is its new rule.
   */
  revise(id: number, o: { text: unknown; reason: unknown; by: string; base?: unknown }): Proposal {
    const now = Date.now();
    const p = this.#openOne(id);
    const reason = reasonOf(o.reason);
    if (p.kind === "constraint") {
      const rule = ruleOf(o.text);
      if (rule === p.text) refuse(400, "no-change", "That is the proposal's rule already.");
      return this.#revised(p, { text: rule, reason, base: 0, by: o.by }, { title: this.#store.get(p.blueprint)?.title ?? p.blueprint, constraint: p.target ?? null, rule }, now);
    }
    if (!p.text) refuse(409, "removal", "A removal has no text to revise: reply to the owner's comment, or withdraw it.");
    const text = textOf(o.text);
    const title = titleOf(text) ?? refuse(400, "no-title", 'A blueprint starts with its title, a "# " line.');
    const bp = this.#store.get(p.blueprint);
    const current = bp?.version ?? 0;
    if (p.edit) {
      if (o.base === undefined || o.base === null) refuse(409, "no-base", noBase(bp!));
      const base = Number(o.base);
      if (!Number.isSafeInteger(base) || base < 1 || base > current) refuse(400, "bad-base", `base is the version of ${p.blueprint} you wrote this from, as you read it with its text.`);
      const merged = base === current ? text : merge3(this.#store.versionText(p.blueprint, base) ?? "", bp!.text, text);
      if (merged === null) refuse(409, "conflict", `This was written against version ${base}, and a newer version changed the same lines. Read it again, then revise against the version you read.`);
      if (merged === bp!.text) refuse(400, "no-change", `${p.blueprint} already says that. If nothing should change, reply to the owner's comment instead.`);
      const [row] = this.#sql(`UPDATE proposals SET text = ?, reason = ?, base = ?, by = ?, status = 'applied', revision = revision + 1, updated = ? WHERE id = ? RETURNING *`, merged, reason, current, o.by, now, id);
      return this.#applyEdit(proposalOf(row!), merged as string, o.by, "revised", now, title);
    }
    const base = o.base === undefined || o.base === null ? p.base : Number(o.base);
    if (!Number.isSafeInteger(base) || base < 0 || base > current) refuse(400, "bad-base", `base is the version of ${p.blueprint} you wrote this from, as you read it with its text.`);
    if (base === p.base && text === p.text) refuse(400, "no-change", "That is the proposal's text already.");
    return this.#revised(p, { text, reason, base, by: o.by }, { title }, now);
  }

  /** Its author answers in words; its text stays. A returned change is answered: pending again, or applied again. */
  reply(id: number, o: { text: unknown; by: string }): Note {
    const now = Date.now();
    const p = this.#store.proposal(id) ?? refuse(404, "not-found", "No such change.");
    if (p.status !== "pending" && p.status !== "returned" && p.status !== "applied") refuse(409, "closed", `This proposal is ${p.status}.`);
    const text = noteOf(o.text, "reply");
    this.#store.room("notes");
    const note = this.#note(id, "agent", o.by, "reply", text, p.revision, now);
    const status = p.status === "returned" ? (p.edit ? "applied" : "pending") : p.status;
    const [row] = this.#sql(`UPDATE proposals SET status = ?, updated = ? WHERE id = ? RETURNING *`, status, now, id);
    const answered = proposalOf(row!);
    this.#change("replied", answered.status === "applied" ? this.#archiveIfNeeded(answered, now) : answered, { text }, now);
    return note;
  }

  /** Its author takes back a proposal that waits (an edit is applied already: they edit again instead). */
  withdraw(id: number, by: string): Proposal {
    const now = Date.now();
    // A repeat by the one who withdrew it (an answer lost on the way, say) answers as the first did: MCP's withdraw is idempotent.
    const was = this.#store.proposal(id);
    if (was?.status === "withdrawn" && this.#store.notes(id).filter((n) => n.kind === "withdrawn").at(-1)?.by === by) return was;
    const p = this.#openOne(id);
    if (p.edit) refuse(409, "applied", "This edit is applied already: revise it, or reply to the owner's comment.");
    const [row] = this.#sql(`UPDATE proposals SET status = 'withdrawn', decided = ?, updated = ? WHERE id = ? RETURNING *`, now, now, id);
    const done = proposalOf(row!);
    this.#note(id, "agent", by, "withdrawn", undefined, done.revision, now);
    this.#change("withdrawn", done, {}, now);
    return done;
  }

  /**
   * Simon acknowledges revision `revision` (the one he read). An edit: it looks good, and leaves what waits for him. A
   * proposal: it takes effect, as the blueprint's next version (merged onto the one there is now, unless they changed
   * the same lines), as the constraint it names, or as the blueprint's removal.
   */
  acknowledge(id: number, revision: unknown, by: string, seen: { current?: unknown; rule?: unknown; through?: unknown } = {}): { proposal: Proposal; version?: number; constraint?: Constraint } {
    const now = Date.now();
    const p = this.#store.proposal(id) ?? refuse(404, "not-found", "No such proposal.");
    if (p.edit) {
      if (p.status !== "applied") refuse(409, "not-waiting", p.status === "returned" ? "This edit went back to its author with your comment: it waits for their answer." : `This edit is ${p.status === "acknowledged" ? "looked at already" : p.status}.`);
      this.#sameRevision(p, revision);
      const version = Number(seen.current);
      const through = Number(seen.through);
      if (!Number.isSafeInteger(version) || version < p.version! || !Number.isSafeInteger(through) || through < 1 || through > Number(this.#sql("SELECT max(id) AS last FROM notes")[0]!.last))
        refuse(400, "no-look", "Open the changes together before saying they look good.");
      const title = titleOf(this.#store.versionText(p.blueprint, version) ?? "") ?? refuse(409, "changed", "Read the changes again.");
      // An older edit may have come back with a reply since this diff was opened. Never close that reply unseen. Only what
      // the page shows counts: it can't say of anything else that it was read.
      if (this.#store.newsInLook(p.blueprint, version, through))
        refuse(409, "changed", "An edit has a new reply. Read the changes again.");
      const count = this.#closeEdits(p.blueprint, version, "acknowledged", "owner", by, now);
      this.#sql("UPDATE blueprints SET lookedThrough = ? WHERE id = ?", version, p.blueprint);
      const done = this.#store.proposal(id)!;
      this.#change("acknowledged", done, { title, version, edit: true, count }, now);
      return { proposal: done, version };
    }
    if (p.status !== "pending") refuse(409, "not-pending", p.status === "returned" ? "This one went back to its author: it waits for their answer." : `This proposal is ${p.status} already.`);
    this.#sameRevision(p, revision);
    const { merged, current, currentText } = this.#store.landing(p);
    // Read landing on another version (or rule) than there is now: what he saw isn't what it would do.
    const moved = p.kind === "constraint" ? typeof seen.rule === "string" && seen.rule !== currentText : seen.current !== undefined && seen.current !== null && Number(seen.current) !== current;
    if (moved) refuse(409, "moved", p.kind === "constraint" ? "That constraint changed since you read it. Read it again." : `${p.blueprint} is at version ${current} now, newer than the one you read this against: read it again.`);
    if (merged === null)
      refuse(
        409,
        "conflict",
        p.kind === "constraint" ? "The constraint it changes is gone: reject it, or comment to send it back." : !this.#store.get(p.blueprint)?.text && this.#store.get(p.blueprint) ? `${p.blueprint} was removed: reject this one.` : `This was written against version ${p.base}, and version ${current} changed the same lines. Comment to send it back for a rewrite.`,
      );
    const [row] = this.#sql(`UPDATE proposals SET status = 'acknowledged', decided = ?, updated = ? WHERE id = ? RETURNING *`, now, now, id);
    let done = proposalOf(row!);
    this.#note(id, "owner", by, "acknowledged", undefined, p.revision, now);
    if (p.kind === "constraint") {
      // The rule it replaces, kept with it: its diff says what changed after the rule is gone.
      if (p.target !== undefined) done = proposalOf(this.#sql(`UPDATE proposals SET was = ? WHERE id = ? RETURNING *`, this.#store.constraint(p.target)?.text ?? "", id)[0]!);
      const constraint = this.#store.writeConstraint(p.blueprint, p.target, p.text, now);
      this.#change("acknowledged", done, { title: this.#store.get(p.blueprint)?.title, constraint: constraint?.id ?? p.target, rule: p.text }, now);
      return { proposal: done, ...(constraint && { constraint }) };
    }
    const title = this.#store.get(p.blueprint)?.title;
    done = this.#apply(done, merged as string, now);
    if (!merged) this.#closeOpen(p.blueprint, by, now, id);
    this.#change("acknowledged", done, { title: titleOf(merged as string) ?? title, version: done.version, ...(!merged && { removed: true }) }, now);
    return { proposal: done, version: done.version! };
  }

  /** Only specs can skip a look. Returned edits still await an answer, and proposals still need a decision. */
  setNoLook(id: string, enabled: unknown, reason: unknown, who: Note["who"], by: string) {
    const bp = this.#store.get(id) ?? refuse(404, "not-found", "No such blueprint.");
    if (!bp.text || bp.kind !== "spec") refuse(409, "not-spec", "Only a current spec can skip a look.");
    if (typeof enabled !== "boolean") refuse(400, "bad-setting", "Set noLook to true or false.");
    const why = reasonOf(reason);
    if (!enabled && !bp.noLook) return { noLook: null, count: 0 };
    // A host that could end it too could archive an edit unseen and leave no sign of it on the page.
    if (!enabled && who !== "owner") refuse(403, "owner-only", "Only the owner can end this setting, on the blueprint's page.");
    const now = Date.now();
    const noLook = enabled ? { reason: why, by, who } : null;
    this.#sql("UPDATE blueprints SET noLook = ?, lookedThrough = NULL WHERE id = ?", noLook ? JSON.stringify(noLook) : null, id);
    const count = enabled ? this.#closeEdits(id, bp.version, "archived", who, by, now, why) : 0;
    this.#store.record("look-setting", id, 0, { noLook: enabled, reason: why, by, count }, now);
    return { noLook, count };
  }

  /** One note on each conversation, one change on the feed for the whole decision. */
  #closeEdits(id: string, version: number, status: "acknowledged" | "archived", who: Note["who"], by: string, now: number, reason?: string) {
    const where = "blueprint = ? AND edit = 1 AND status = 'applied' AND version <= ?";
    this.#sql(`INSERT INTO notes (proposal, who, by, kind, text, revision, at)
      SELECT id, ?, ?, ?, ?, revision, ? FROM proposals WHERE ${where}`, who, by, status, reason ?? null, now, id, version);
    return this.#sql(`UPDATE proposals SET status = ?, decided = ?, updated = ? WHERE ${where} RETURNING id`, status, now, now, id, version).length;
  }

  #archiveIfNeeded(p: Proposal, now: number): Proposal {
    const setting = this.#store.get(p.blueprint)?.noLook;
    if (!setting) return p;
    this.#note(p.id, setting.who, setting.by, "archived", setting.reason, p.revision, now);
    return proposalOf(this.#sql("UPDATE proposals SET status = 'archived', decided = ? WHERE id = ? RETURNING *", now, p.id)[0]!);
  }

  /** Simon closes a proposal without taking it; a note says why, if he gave one. */
  reject(id: number, o: { revision?: unknown; note?: unknown; by: string }): Proposal {
    const now = Date.now();
    const p = this.#openOne(id);
    if (p.edit) refuse(409, "applied", "This edit is applied already: comment to send it back to its author.");
    if (o.revision !== undefined) this.#sameRevision(p, o.revision);
    const note = typeof o.note === "string" && o.note.trim() ? noteOf(o.note, "note") : undefined;
    const [row] = this.#sql(`UPDATE proposals SET status = 'rejected', decided = ?, updated = ? WHERE id = ? RETURNING *`, now, now, id);
    const done = proposalOf(row!);
    this.#note(id, "owner", o.by, "rejected", note, p.revision, now);
    this.#change("rejected", done, { ...(note && { comment: note }) }, now);
    return done;
  }

  /** Simon's comment on a proposal or an edit: it goes back to whoever made it, to answer. */
  comment(id: number, o: { revision?: unknown; text: unknown; by: string }): Proposal {
    const now = Date.now();
    const p = this.#store.proposal(id) ?? refuse(404, "not-found", "No such change.");
    if (p.status !== "pending" && p.status !== "returned" && p.status !== "applied") refuse(409, "closed", `This proposal is ${p.status}.`);
    if (o.revision !== undefined) this.#sameRevision(p, o.revision);
    const text = noteOf(o.text, "comment");
    const [row] = this.#sql(`UPDATE proposals SET status = 'returned', updated = ? WHERE id = ? RETURNING *`, now, id);
    const done = proposalOf(row!);
    this.#note(id, "owner", o.by, "comment", text, p.revision, now);
    this.#change("returned", done, { comment: text, ...(done.version !== undefined && { version: done.version }) }, now);
    return done;
  }

  /**
   * A constraint made, changed or removed (`remove`). The owner in person (`owner`): it takes effect at once. An agent:
   * a proposal that waits for him, with a reason. `attempt`: the page's id for one try of his to add one, so that the same
   * try sent again (its answer was lost, or is still to come) adds it once.
   */
  constrain(o: { blueprint: unknown; attempt?: unknown; id?: unknown; text?: unknown; remove?: unknown; was?: unknown; reason?: unknown; by: string; via: string; owner: boolean }): { proposal?: Proposal; constraint?: Constraint } {
    const now = Date.now();
    const blueprint = typeof o.blueprint === "string" ? o.blueprint.trim() : "";
    const bp = (ID.test(blueprint) && this.#store.get(blueprint)) || undefined;
    if (!bp?.text) refuse(404, "not-found", `No blueprint ${blueprint.slice(0, 40)}.`);
    const target = o.id === undefined || o.id === null ? undefined : Number(o.id);
    const existing = target === undefined ? undefined : this.#store.constraint(target);
    if (target !== undefined && existing?.blueprint !== blueprint) refuse(404, "no-constraint", `${blueprint} has no constraint ${String(o.id).slice(0, 20)}.`);
    // `was`: the rule as its changer read it; changed since (another window, an agent's proposal taken), refused.
    if (typeof o.was === "string" && existing && existing.text !== o.was) refuse(409, "changed", `The constraint changed while you had it open. It reads now: ${existing.text}`);
    const remove = o.remove === true;
    if (remove && target === undefined) refuse(400, "no-constraint", "Name the constraint to remove (id).");
    const text = remove ? "" : ruleOf(o.text);
    if (existing && text === existing.text) refuse(400, "no-change", "That is the constraint as it is.");
    const attempt = o.owner && target === undefined && typeof o.attempt === "string" && o.attempt ? o.attempt.slice(0, 64) : undefined;
    const added = attempt && this.#store.attempted(blueprint, attempt, text);
    if (added) return { constraint: added };
    if (target === undefined && this.#store.constraints(blueprint).length >= MAX_CONSTRAINTS) refuse(507, "full", `A blueprint has at most ${MAX_CONSTRAINTS} constraints.`);
    if (o.owner) {
      const constraint = this.#store.writeConstraint(blueprint, target, text, now, attempt);
      this.#store.record("constrained", blueprint, 0, { constraint: constraint?.id ?? target, rule: text, ...(remove && { removed: true }) }, now);
      return constraint ? { constraint } : {};
    }
    const reason = reasonOf(o.reason);
    const [same] = this.#sql(`SELECT id FROM proposals WHERE blueprint = ? AND kind = 'constraint' AND status IN ('pending', 'returned') AND target IS ? AND text = ?`, blueprint, target ?? null, text);
    if (same) refuse(409, "duplicate", `#${same.id} proposes that already: it waits for the owner.`);
    return { proposal: this.#propose({ blueprint, kind: "constraint", target, base: 0, text, reason, by: o.by, via: o.via }, { title: bp!.title, constraint: target ?? null, rule: text }, now) };
  }

  /**
   * A blueprint removed: its newest version is empty, it leaves the list, and its versions stay. The owner in person
   * (`owner`): at once, and what was still open on it closes. An agent: a proposal that waits for him, with a reason.
   */
  remove(id: string, o: { version?: unknown; reason?: unknown; by: string; via: string; owner: boolean }): { proposal?: Proposal; version?: number } {
    const now = Date.now();
    const bp = this.#store.get(id) ?? refuse(404, "not-found", `No blueprint ${id}.`);
    if (!bp.text) refuse(409, "removed", `${id} was removed already, in version ${bp.version}.`);
    // `version`: the one its remover read; a newer one came in since, refused, so it's looked at first.
    if (o.version !== undefined && o.version !== null && Number(o.version) !== bp.version) refuse(409, "changed", `Version ${bp.version} came in while you had this open: look at it first.`);
    if (o.owner) {
      const reason = typeof o.reason === "string" && o.reason.trim() ? reasonOf(o.reason) : "Removed";
      const version = this.#store.version(id, bp.kind, "", { by: o.by, reason }, now);
      this.#closeOpen(id, o.by, now);
      this.#store.record("removed", id, 0, { title: bp.title, version, by: o.by }, now);
      return { version };
    }
    const reason = reasonOf(o.reason);
    const [same] = this.#sql(`SELECT id FROM proposals WHERE blueprint = ? AND kind != 'constraint' AND status IN ('pending', 'returned') AND text = ''`, id);
    if (same) refuse(409, "duplicate", `#${same.id} proposes removing it already: it waits for the owner.`);
    return { proposal: this.#propose({ blueprint: id, kind: bp.kind, base: bp.version, text: "", reason, by: o.by, via: o.via }, { title: bp.title, removal: true }, now) };
  }

  /** A proposal that waits for the owner: its first revision, note and change. */
  #propose(o: { blueprint: string; kind: Of; target?: number; base: number; text: string; reason: string; by: string; via: string }, extra: Record<string, unknown>, now: number): Proposal {
    if (this.#open(o.blueprint) >= MAX_OPEN) refuse(429, "too-many", `${o.blueprint} has ${MAX_OPEN} open proposals already: let the owner get through them, or revise one.`);
    if (o.kind !== "constraint" && o.text) {
      const [same] = this.#sql(`SELECT id FROM proposals WHERE blueprint = ? AND status IN ('pending', 'returned') AND text = ?`, o.blueprint, o.text);
      if (same) refuse(409, "duplicate", `#${same.id} proposes that text already: it waits for the owner.`);
    }
    this.#store.room("proposals");
    const [row] = this.#sql(
      `INSERT INTO proposals (blueprint, kind, edit, target, base, text, reason, by, via, status, revision, created, updated) VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, 'pending', 1, ?, ?) RETURNING *`,
      o.blueprint,
      o.kind,
      o.target ?? null,
      o.base,
      o.text,
      o.reason,
      o.by,
      o.via,
      now,
      now,
    );
    const p = proposalOf(row!);
    this.#revision(p, o.text);
    this.#note(p.id, "agent", o.by, "proposed", o.reason, 1, now);
    this.#change("proposed", p, extra, now);
    return p;
  }

  /** Applies an edit proposal as the blueprint's next version, recording its revision, note, and applied change. */
  #applyEdit(proposal: Proposal, text: string, by: string, noteKind: "edited" | "revised", now: number, fallbackTitle?: string): Proposal {
    const applied = this.#apply(proposal, text, now);
    this.#revision(applied, text);
    this.#note(applied.id, "agent", by, noteKind, applied.reason, applied.revision, now);
    const done = this.#archiveIfNeeded(applied, now);
    this.#change("applied", done, { title: titleOf(text) ?? fallbackTitle, version: applied.version }, now);
    return done;
  }

  /** Removal archives open edits and rejects outstanding proposals. */
  #closeOpen(id: string, by: string, now: number, except = 0) {
    this.#sql("UPDATE blueprints SET lookedThrough = NULL WHERE id = ?", id);
    for (const r of this.#sql(`SELECT * FROM proposals WHERE blueprint = ? AND id != ? AND (status IN ('pending', 'returned') OR (edit = 1 AND status = 'applied'))`, id, except)) {
      const p = proposalOf(r);
      const status = p.edit ? "archived" : "rejected";
      const [row] = this.#sql(`UPDATE proposals SET status = ?, decided = ?, updated = ? WHERE id = ? RETURNING *`, status, now, now, p.id);
      const note = "The blueprint was removed.";
      this.#note(p.id, "owner", by, status, note, p.revision, now);
      this.#change(status, proposalOf(row!), { comment: note }, now);
    }
  }

  #open = (id: string) => Number(this.#sql(`SELECT count(*) AS n FROM proposals WHERE blueprint = ? AND status IN ('pending', 'returned')`, id)[0]?.n ?? 0);

  /** A proposal's next revision: it waits for the owner again. */
  #revised(p: Proposal, o: { text: string; reason: string; base: number; by: string }, extra: Record<string, unknown>, now: number): Proposal {
    const [row] = this.#sql(`UPDATE proposals SET text = ?, reason = ?, base = ?, status = 'pending', revision = revision + 1, updated = ? WHERE id = ? RETURNING *`, o.text, o.reason, o.base, now, p.id);
    const next = proposalOf(row!);
    this.#revision(next, o.text);
    this.#note(p.id, "agent", o.by, "revised", o.reason, next.revision, now);
    this.#change("revised", next, extra, now);
    return next;
  }

  #revision(p: Proposal, text: string) {
    this.#sql(`INSERT OR REPLACE INTO revisions (proposal, revision, text) VALUES (?, ?, ?)`, p.id, p.revision, text);
  }

  /** `text` as the blueprint's next version, made by `p`; `p` as it is after. */
  #apply(p: Proposal, text: string, now: number): Proposal {
    const version = this.#store.version(p.blueprint, p.kind === "constraint" ? "spec" : p.kind, text, { proposal: p.id, by: p.by, reason: p.reason }, now);
    const [row] = this.#sql(`UPDATE proposals SET version = ? WHERE id = ? RETURNING *`, version, p.id);
    return proposalOf(row!);
  }

  #openOne(id: number): Proposal {
    const p = this.#store.proposal(id) ?? refuse(404, "not-found", "No such change.");
    if (p.status !== "pending" && p.status !== "returned") refuse(409, "closed", p.status === "applied" ? "This edit is applied: edit the blueprint again." : `This proposal is ${p.status}.`);
    return p;
  }

  #sameRevision(p: Proposal, revision: unknown) {
    if (revision === undefined || revision === null) refuse(400, "no-revision", "Say which revision you read (revision).");
    if (Number(revision) !== p.revision) refuse(409, "revised", `It was revised while you read it (now revision ${p.revision}). Read it again.`);
  }

  #note(proposal: number, who: Note["who"], by: string, kind: Note["kind"], text: string | undefined, revision: number, at: number): Note {
    const [r] = this.#sql(`INSERT INTO notes (proposal, who, by, kind, text, revision, at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`, proposal, who, by, kind, text ?? null, revision, at);
    return { id: Number(r!.id), who, by, kind, ...(text !== undefined && { text }), revision, at };
  }

  #change(kind: Change["kind"], p: Proposal, extra: Record<string, unknown>, at: number) {
    this.#store.record(kind, p.blueprint, p.id, { reason: p.reason, by: p.by, status: p.status, revision: p.revision, base: p.base, of: p.kind, ...(p.edit && { edit: true }), ...extra }, at);
  }
}
