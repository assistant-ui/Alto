// The file's candidates, roles and settings, in its SQLite. Candidates have keys HC-1, HC-2… The same mail, chat or address
// again is the same person, brought up to date. Nothing here sends anything: the Outbox is another app's, and its items are
// only kept by their names, as somebody says them (rejected, invited, sent, withdrawn).
import { StatewireReject } from "statewire/host";
import {
  askLine,
  candidateLabel,
  HIRING_WAITING,
  interviewDraft,
  linksIn,
  mergeLinks,
  OPEN_STAGES,
  ownHosts,
  ROLE_BUCKETS,
  type Candidate,
  type HiringActor,
  type HiringAsk,
  type HiringFile,
  type HiringLink,
  type HiringMessage,
  type HiringProfile,
  type HiringRole,
  type HiringSettings,
  type HiringSource,
  type HiringStage,
} from "../../shared/hiring";
import type { HiringGithub } from "../../shared/github";
import { afterIt, afterMove, atFirst, movedBack, notAhead, spotOf, withHappened, type Happened, type Spot } from "../../shared/progress";

type Query = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** What can be given of a candidate. `message`: what they wrote. */
export type CandidateInput = {
  name?: string;
  email?: string;
  contact?: string;
  role?: string;
  aim?: string;
  source?: HiringSource;
  account?: string;
  location?: string;
  mailLink?: string;
  receivedAt?: string;
  mailId?: string;
  chatId?: string;
  network?: string;
  link?: string;
  subject?: string;
  archiveId?: string;
  /** What their later messages are known by, beside mailId and chatId. */
  refs?: string[];
  links?: HiringLink[];
  files?: HiringFile[];
  message?: string;
  stage?: HiringStage;
  summary?: string;
  notes?: string;
  conversation?: string;
};

/** `at`: when the last of it came, in ms. `key`: whose file it will be. */
type Coming = { at: number; size: number; key?: string };

/** What a file has beside its candidates, as /export answers it and an import takes it (whole.ts). `hiring`: of which form the export is. */
export type Head = { hiring: 1; roles: HiringRole[]; rolesSync?: { at: string; error?: string }; rolesAsked?: string; settings: HiringSettings; lastKey: number };
/** One candidate there: with what they are found by, and their GitHub. */
export type One = { candidate: Candidate; refs: string[]; github?: HiringGithub };

const MAX_TEXT = 20_000;
const MAX_MESSAGES = 50;
const MAX_LINKS = 20;
const MAX_FILES = 40;

const no = (message: string, code: string) => new StatewireReject(message, { code });
const clean = (s: string | undefined, max = 300) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const norm = (email: string | undefined) => email?.trim().toLowerCase() || undefined;
/** What is given, with their words cut to what is kept, and the links of all of them: one cut in half would be somebody else's page. */
const bounded = (input: CandidateInput, ours: readonly string[]): CandidateInput => (input.message === undefined ? input : { ...input, message: input.message.slice(0, MAX_TEXT), links: mergeLinks(input.links ?? [], linksIn(input.message, ours)) });
/** Which file one is, among a candidate's: its attachment, else its mail and name (two mails may each bring a resume.pdf). */
const fileId = (f: HiringFile) => f.attachment ?? (f.mailId ? `${f.mailId}/${f.name}` : f.name);

/** The only way somebody who is here comes to another stage. `at`: when they did; where they were moved since, that stays. What comes in by itself ("auto") moves nobody whom somebody put where they are. */
const moved = (c: Candidate, stage: HiringStage, by: HiringActor, at: string) => (older(at, { at: c.stageAt }) || (by === "auto" && c.stageBy !== "auto") ? {} : { stage, stageAt: at, stageBy: by, happened: afterMove(c, stage, at) });

/** What couldn't be done, but for these: they are asked again, or done, or no longer wanted. */
function without(refused: Candidate["refused"], ...asks: HiringAsk[]): Candidate["refused"] {
  const left = Object.entries(refused ?? {}).filter(([what]) => !asks.includes(what as HiringAsk));
  return left.length ? Object.fromEntries(left) : undefined;
}

/** The only way a note lands: the request for one is done, unless it is newer, and a New candidate is screened. An older note than theirs changes nothing. */
function noted(c: Candidate, text: string, by: HiringActor, at: string, proof?: NonNullable<Candidate["summary"]>["proof"]): Partial<Candidate> {
  if (older(at, c.summary)) return {};
  const asked = c.screenRequestedAt && older(at, { at: c.screenRequestedAt }) ? c.screenRequestedAt : undefined;
  return { summary: { text: text.trim(), by, at, ...(proof && { proof }) }, screenRequestedAt: asked, refused: without(c.refused, "screen"), ...(c.stage === "new" && moved(c, "screened", by, at)) };
}

/** A stop stands while something is left that it was for: what waits in the Outbox, or was asked for before it. Not for what a person asks after it. */
const stopFor = ({ rejection, interview, inviteAsked }: Pick<Candidate, "rejection" | "interview" | "inviteAsked">, stopAt: string | undefined): { stopAt?: string } => {
  const before = (at: string | undefined) => !!at && !!stopAt && at < stopAt;
  const waits = (rejection && !rejection.sentAt && (!!rejection.outbox || before(rejection.requestedAt))) || (interview && !interview.sentAt) || before(inviteAsked?.at);
  return { stopAt: waits ? stopAt : undefined };
};

/** The invite they wrote, kept until one is sent. The file's own words are here anyway. */
const keepWords = (asked: Candidate["inviteAsked"]) => asked && !asked.standard && { inviteWords: { ...(asked.subject && { subject: asked.subject }), text: asked.text } };

/** When something was that is told now: now, unless they say. A clock that is ahead says now too, or all that comes after would be older. */
const then = (at?: string) => (at !== undefined && Date.parse(at) < Date.now() ? at : new Date().toISOString());
/** Told later, and something newer is here already: that stays. */
const older = (at: string, is: { at: string } | undefined) => !!is && Date.parse(at) < Date.parse(is.at);

function addMessage(list: readonly HiringMessage[], m: HiringMessage): HiringMessage[] {
  // A mail's first words come before all of it: the longer of the two is the message.
  const first = m.mailId ? list.find((x) => x.mailId === m.mailId && x.at === m.at && x.from === m.from) : undefined;
  if (first) return first.text.length >= m.text.length ? [...list] : list.map((x) => (x === first ? { ...x, ...m } : x));
  if (list.some((x) => x.at === m.at && x.from === m.from && x.text === m.text)) return [...list];
  return [...list, m].sort((a, b) => a.at.localeCompare(b.at)).slice(-MAX_MESSAGES);
}

/** One list of both: a file is what fileId says, or, by name, one kept without where it came from. */
function mergeFiles(a: readonly HiringFile[], b: readonly HiringFile[]): HiringFile[] {
  const out = a.map((f) => ({ ...f }));
  const placed = (x: HiringFile) => !!(x.attachment ?? x.mailId);
  for (const f of b) {
    const same = out.find((x) => fileId(x) === fileId(f)) ?? out.find((x) => x.name === f.name && !(placed(x) && placed(f)));
    // The size of bytes that are here is theirs, whatever somebody says it is.
    if (same) Object.assign(same, { ...f, ...(f.text === undefined && same.text !== undefined && { text: same.text }), ...(same.attachment && { size: same.size }) });
    else out.push({ ...f });
  }
  if (out.length > MAX_FILES) throw no(`A candidate has at most ${MAX_FILES} files.`, "full");
  return out;
}

/** What is kept from when a call that only words spoke of was among it (`unsure`): that is nothing that happened. */
export const tookPlace = (happened: readonly Happened[]) => happened.filter((h) => !(h as { unsure?: true } | null)?.unsure);

export class Store {
  readonly #sql: Query;

  constructor(sql: Query) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS hiring_roles (id TEXT PRIMARY KEY, data TEXT NOT NULL, open INTEGER NOT NULL DEFAULT 1, first_at TEXT NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS hiring_candidates (key TEXT PRIMARY KEY, n INTEGER NOT NULL, email TEXT, stage TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL)`);
    sql(`CREATE INDEX IF NOT EXISTS hiring_candidates_email ON hiring_candidates (email)`);
    // An import's candidates until all of them are in: each with their refs and GitHub, as JSON.
    sql(`CREATE TABLE IF NOT EXISTS hiring_import (key TEXT PRIMARY KEY, n INTEGER NOT NULL, email TEXT, stage TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL, refs TEXT NOT NULL, github TEXT)`);
    // One that was stopped while it was read left some there.
    this.clearWaiting();
    // What a candidate is found by: "mail:" and "chat:" with their ids.
    sql(`CREATE TABLE IF NOT EXISTS hiring_refs (ref TEXT PRIMARY KEY, key TEXT NOT NULL)`);
    sql(`CREATE INDEX IF NOT EXISTS hiring_refs_key ON hiring_refs (key)`);
    // settings, roles (when they were last read), rolesAsked, lastKey, imported (all numbers up to this one were given before the file counted them: an import's, or an older file's), "gone:" and the key of somebody removed, "github:" and a key, "drop:" and an attachment whose bytes have to go, and "in:" and a blob that isn't all here: a file that comes in parts, or an import's.
    sql(`CREATE TABLE IF NOT EXISTS hiring_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)`);
    // What couldn't be done was once one for all asks, with the invite's words in it.
    for (const row of sql(`SELECT data FROM hiring_candidates WHERE json_extract(data, '$.refused.what') IS NOT NULL`)) {
      const { refused, ...c } = this.#parse(row) as Candidate & { refused: { what: HiringAsk; why: string; at: string; words?: Candidate["inviteWords"] } };
      this.#save({ ...c, ...(refused.words && { inviteWords: refused.words }), refused: { [refused.what]: { why: refused.why, at: refused.at } } });
    }
    for (const row of sql(`SELECT data FROM hiring_candidates WHERE EXISTS (SELECT 1 FROM json_each(data, '$.happened') WHERE json_extract(value, '$.unsure'))`)) {
      const c = this.#parse(row);
      this.#save({ ...c, happened: tookPlace(c.happened!) });
    }
    // Since when somebody is at the first call was once worked out each time.
    for (const row of sql(`SELECT data FROM hiring_candidates WHERE json_type(data, '$.firstAt') IS NULL`)) this.#save(this.#parse(row));
  }

  // ── Reading ──

  #row(key: string) {
    return this.#sql(`SELECT data FROM hiring_candidates WHERE key = ?`, key.trim().toUpperCase())[0];
  }
  #parse = (row: Record<string, unknown>) => JSON.parse(String(row.data)) as Candidate;

  has(key: string) {
    return !!this.#row(key);
  }

  get(key: string): Candidate {
    const row = typeof key === "string" ? this.#row(key) : undefined;
    if (!row) throw no("That candidate isn't in this file.", "not-found");
    return this.#parse(row);
  }

  /** By key, address or exact name. */
  find(ref: string): Candidate {
    const k = ref.trim();
    if (/^HC-\d+$/i.test(k)) return this.get(k);
    const byEmail = this.#sql(`SELECT data FROM hiring_candidates WHERE email = ?`, norm(k) ?? "");
    if (byEmail.length === 1) return this.#parse(byEmail[0]!);
    const byName = this.all().filter((c) => c.name.toLowerCase() === k.toLowerCase());
    if (byName.length === 1) return byName[0]!;
    if (byName.length > 1) throw no(`That is more than one candidate: ${byName.map((c) => c.key).join(", ")}.`, "ambiguous");
    throw no("That candidate isn't in this file.", "not-found");
  }

  all(): Candidate[] {
    return this.#sql(`SELECT data FROM hiring_candidates ORDER BY n`).map(this.#parse);
  }

  roles(): HiringRole[] {
    return this.#sql(`SELECT data, open, first_at FROM hiring_roles`)
      .map((r) => ({ ...(JSON.parse(String(r.data)) as HiringRole), open: !!r.open, firstSeenAt: String(r.first_at) }))
      .sort((a, b) => Number(b.open) - Number(a.open) || a.title.localeCompare(b.title));
  }

  #meta<T>(k: string): T | undefined {
    const [row] = this.#sql(`SELECT v FROM hiring_meta WHERE k = ?`, k);
    return row && (JSON.parse(String(row.v)) as T);
  }
  #setMeta(k: string, v: unknown) {
    if (v === undefined) this.#sql(`DELETE FROM hiring_meta WHERE k = ?`, k);
    else this.#sql(`INSERT INTO hiring_meta (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v`, k, JSON.stringify(v));
  }

  settings = (): HiringSettings => this.#meta<HiringSettings>("settings") ?? {};
  rolesSync = () => this.#meta<{ at: string; error?: string }>("roles");
  rolesAsked = () => this.#meta<string>("rolesAsked");
  github = (key: string) => this.#meta<HiringGithub>(`github:${key}`);

  // ── Writing ──

  #ours = () => ownHosts(this.settings(), this.roles());

  #save(is: Candidate, refs: readonly string[] = []): Candidate {
    const c = { ...is, firstAt: atFirst(is) };
    this.#sql(
      `INSERT INTO hiring_candidates (key, n, email, stage, data, created_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET email = excluded.email, stage = excluded.stage, data = excluded.data`,
      c.key, Number(c.key.slice(3)), norm(c.email) ?? null, c.stage, JSON.stringify(c), c.createdAt,
    );
    // What later messages are matched by.
    for (const ref of [c.mailId && `mail:${c.mailId}`, c.chatId && `chat:${c.chatId}`, ...refs]) if (ref) this.#sql(`INSERT INTO hiring_refs (ref, key) VALUES (?, ?) ON CONFLICT (ref) DO NOTHING`, ref, c.key);
    return c;
  }

  /** The next one, or `given` by who counts them elsewhere: never one given before, a removed candidate's neither. */
  #nextKey(given?: string) {
    const last = this.#meta<number>("lastKey") ?? 0;
    const n = given === undefined ? last + 1 : Number(given.slice("HC-".length));
    // A file from before this was kept: all up to its last were given.
    if (this.#meta("imported") === undefined) this.#setMeta("imported", last);
    // Those told out of their order are free still.
    if (n <= this.#meta<number>("imported")! || this.#meta(`gone:HC-${n}`)) throw no(`HC-${n} was given before.`, "taken");
    this.#setMeta("lastKey", Math.max(last, n));
    return `HC-${n}`;
  }

  #owner(ref: string): string | undefined {
    const key = this.#sql(`SELECT key FROM hiring_refs WHERE ref = ?`, ref)[0]?.key;
    return key === undefined ? undefined : String(key);
  }

  /** Who a message is from: the same mail or chat, else the same address. */
  #known(o: CandidateInput): Candidate | undefined {
    const key = [o.mailId && `mail:${o.mailId}`, o.chatId && `chat:${o.chatId}`, ...(o.refs ?? [])].map((ref) => ref && this.#owner(ref)).find(Boolean);
    if (key) return this.get(key);
    const email = norm(o.email);
    const [row] = email ? this.#sql(`SELECT data FROM hiring_candidates WHERE email = ? ORDER BY n DESC LIMIT 1`, email) : [];
    return row && this.#parse(row);
  }

  #message(input: CandidateInput, at: string): HiringMessage | undefined {
    if (!input.message?.trim()) return undefined;
    return { at: input.receivedAt ?? at, from: "candidate", text: input.message, ...(input.subject && { subject: clean(input.subject) }), ...(input.mailId && { mailId: input.mailId }), ...(input.link && { link: input.link }) };
  }

  /** A role as somebody names it: a listed one's id or title, or a bucket. */
  #role(role: string | undefined): string | undefined {
    if (!role) return undefined;
    const r = role.trim().toLowerCase();
    const roles = this.roles();
    const hit = roles.find((x) => x.id === r || x.title.toLowerCase() === r) ?? ROLE_BUCKETS.find((b) => b.id === r);
    if (!hit) throw no(`There is no such role. The roles are ${[...roles, ...ROLE_BUCKETS].map((x) => x.id).join(", ")}.`, "invalid");
    return hit.id;
  }

  /** Adds a candidate, or, where the same mail, chat or address is here, brings that one up to date. `key`: their number elsewhere. Somebody else who has it here stays as they are. */
  add(sent: CandidateInput, by: HiringActor, { key, at: when }: { key?: string; at?: string } = {}): { candidate: Candidate; created: boolean } {
    const at = then(when);
    const input = { ...bounded(sent, this.#ours()), role: this.#role(sent.role) };
    const name = clean(input.name, 120);
    const was = key === undefined ? this.#known(input) : this.has(key) ? this.get(key) : undefined;
    const same = (a: string | undefined, b: string | undefined) => a !== undefined && a === b;
    if (key && was && !(same(when, was.createdAt) || same(input.mailId, was.mailId) || same(input.chatId, was.chatId) || same(norm(input.email), norm(was.email)))) throw no(`${key} is somebody else here.`, "taken");
    const message = this.#message(input, at);
    if (was) {
      const c = this.#patched(was, input, by, at);
      if (message) c.messages = addMessage(c.messages, message);
      return { candidate: this.#save(c, input.refs), created: false };
    }
    if (!name && !norm(input.email)) throw no("A candidate needs a name or an address.", "invalid");
    const c: Candidate = {
      key: this.#nextKey(key),
      name,
      ...(norm(input.email) && { email: norm(input.email) }),
      ...(input.contact && { contact: clean(input.contact, 200) }),
      role: input.role ?? "general",
      aim: clean(input.aim ?? input.subject ?? (input.message ? askLine(input.message) : ""), 200) || "Asked about a role",
      source: input.source ?? (input.mailId?.startsWith("microsoft") ? "outlook" : input.mailId ? "gmail" : input.chatId ? "beeper" : "other"),
      ...(input.account && { account: input.account }),
      ...(input.location?.trim() && { location: clean(input.location, 120) }),
      ...(input.mailLink && { mailLink: input.mailLink }),
      receivedAt: input.receivedAt ?? at,
      ...(input.mailId && { mailId: input.mailId }),
      ...(input.chatId && { chatId: input.chatId }),
      ...(input.network && { network: input.network }),
      ...(input.link && { link: input.link }),
      ...(input.subject && { subject: clean(input.subject) }),
      ...(input.archiveId && { archiveId: input.archiveId }),
      links: (input.links ?? []).slice(0, MAX_LINKS),
      files: mergeFiles([], input.files ?? []),
      stage: input.stage ?? "new",
      stageAt: at,
      stageBy: by,
      happened: afterMove({ stage: "new", stageAt: at }, input.stage ?? "new", at),
      ...(input.conversation && { conversation: input.conversation }),
      ...(input.notes && { notes: input.notes }),
      messages: message ? [message] : [],
      // As they have it where they are counted, whatever this clock says: it tells two people by one number apart.
      createdAt: (key && when) || at,
      createdBy: by,
    };
    return { candidate: this.#save({ ...c, ...(input.summary?.trim() && noted(c, input.summary, by, at)) }, input.refs), created: true };
  }

  /** What came in by itself ("auto") fills in what isn't known, and never changes what somebody said. */
  #patched(was: Candidate, input: CandidateInput, by: HiringActor, at: string): Candidate {
    const c: Candidate = { ...was };
    const said = by !== "auto";
    if (input.name?.trim() && said) c.name = clean(input.name, 120);
    if (input.email && (!c.email || said)) c.email = norm(input.email);
    if (input.contact !== undefined && (said || !c.contact)) c.contact = clean(input.contact, 200) || undefined;
    if (input.role && said) c.role = input.role;
    if (input.aim && said) c.aim = clean(input.aim, 200);
    if (input.source && said) c.source = input.source;
    if (input.account && !c.account) c.account = input.account;
    if (input.location !== undefined && (said || !c.location)) c.location = clean(input.location, 120) || undefined;
    if (input.mailLink && (!c.mailLink || said)) c.mailLink = input.mailLink;
    if (input.receivedAt && said) c.receivedAt = input.receivedAt;
    if (input.mailId && !c.mailId) c.mailId = input.mailId;
    if (input.chatId && !c.chatId) c.chatId = input.chatId;
    if (input.network && (!c.network || said)) c.network = input.network;
    if (input.link && (!c.link || said)) c.link = input.link;
    if (input.subject && !c.subject) c.subject = clean(input.subject);
    // The first message's own: another mail's id beside this one's would mix up their files.
    if (input.archiveId && !c.archiveId && (!input.mailId || input.mailId === c.mailId)) c.archiveId = input.archiveId;
    if (input.links?.length) c.links = mergeLinks(c.links, input.links).slice(0, MAX_LINKS);
    if (input.files?.length) c.files = mergeFiles(c.files, input.files);
    if (input.conversation !== undefined && (said || !c.conversation)) c.conversation = input.conversation || undefined;
    if (input.notes !== undefined && (said || !c.notes)) c.notes = input.notes || undefined;
    if (input.stage && said && input.stage !== c.stage) Object.assign(c, moved(c, input.stage, by, at));
    if (input.summary?.trim() && (said || !c.summary)) Object.assign(c, noted(c, input.summary, by, at));
    return c;
  }

  update(key: string, sent: CandidateInput, by: HiringActor): Candidate {
    const input = { ...bounded(sent, this.#ours()), role: this.#role(sent.role) };
    const at = new Date().toISOString();
    const c = this.#patched(this.get(key), input, by, at);
    const message = this.#message(input, at);
    if (message) c.messages = addMessage(c.messages, message);
    return this.#save(c, input.refs);
  }

  /** One more message between them, and nothing else of them changes. */
  message(key: string, from: HiringMessage["from"], text: string, { at = new Date().toISOString(), ...rest }: Partial<Pick<HiringMessage, "at" | "subject" | "mailId" | "link">>): Candidate {
    const c = this.get(key);
    return this.#save({ ...c, messages: addMessage(c.messages, { at, from, text, ...rest }) });
  }

  /** `at`: when it was, told later: a move since then stays. */
  stage(key: string, stage: HiringStage, by: HiringActor, at?: string): Candidate {
    const c = this.get(key);
    if (at === undefined && c.stage === stage) return c;
    return this.#save({ ...c, ...moved(c, stage, by, then(at)) });
  }

  summary(key: string, text: string, by: HiringActor, when?: string, proof?: NonNullable<Candidate["summary"]>["proof"]): Candidate {
    if (!text.trim()) throw no("The note is empty.", "empty");
    const c = this.get(key);
    return this.#save({ ...c, ...noted(c, text, by, then(when), proof) });
  }

  /** A location they had none for is filled in from it. */
  setProfile(key: string, profile: Omit<HiringProfile, "at">, when?: string): Candidate {
    const at = then(when);
    const c = this.get(key);
    if (older(at, c.profile)) return c;
    return this.#save({ ...c, profile: { ...profile, at }, ...(!c.location && profile.location && { location: profile.location }) });
  }

  setGithub(key: string, found: HiringGithub): Candidate {
    const c = this.get(key);
    this.#setMeta(`github:${c.key}`, found);
    return c;
  }

  setSettings(next: HiringSettings) {
    this.#setMeta("settings", Object.fromEntries(Object.entries({ ...this.settings(), ...next }).filter(([, v]) => (typeof v === "string" || Array.isArray(v) ? v.length : v))));
  }

  /** The roles as the job pages list them now: one that isn't listed any more is closed, and kept. With an `error` and no roles, they stay as they were. */
  setRoles(listed: Omit<HiringRole, "open" | "firstSeenAt" | "syncedAt">[] | undefined, error?: string, when?: string) {
    const at = then(when);
    if (older(at, this.rolesSync())) return { added: [], closed: [] };
    const before = new Map(this.roles().map((r) => [r.id, r]));
    for (const r of listed ?? [])
      this.#sql(`INSERT INTO hiring_roles (id, data, open, first_at) VALUES (?, ?, 1, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data, open = 1`, r.id, JSON.stringify({ ...r, syncedAt: at }), before.get(r.id)?.firstSeenAt ?? at);
    const now = new Set((listed ?? [...before.values()].filter((r) => r.open)).map((r) => r.id));
    const closed = [...before.values()].filter((r) => r.open && !now.has(r.id)).map((r) => r.id);
    for (const id of closed) this.#sql(`UPDATE hiring_roles SET open = 0 WHERE id = ?`, id);
    this.#setMeta("roles", { at, ...(error && { error }) });
    const asked = this.rolesAsked();
    if (asked && !older(at, { at: asked })) this.#setMeta("rolesAsked", undefined);
    return { added: (listed ?? []).filter((r) => !before.get(r.id)?.open).map((r) => r.id), closed };
  }

  // ── What a person asks of the agent ──

  askRoles() {
    this.#setMeta("rolesAsked", new Date().toISOString());
  }

  askScreen(key: string): Candidate {
    const c = this.get(key);
    return this.#save({ ...c, refused: without(c.refused, "screen"), screenRequestedAt: new Date().toISOString() });
  }

  askReject(key: string): Candidate {
    const c = this.get(key);
    if (c.rejection?.outbox) throw no(`A rejection for ${candidateLabel(c)} is in the Outbox already (${c.rejection.outbox}).`, "already");
    const { stopAt, ...rest } = this.#uninvited(c);
    return this.#save({ ...rest, ...stopFor({ interview: c.interview }, stopAt), refused: without(c.refused, "reject", "invite"), rejection: { requestedAt: new Date().toISOString() } });
  }

  /** An invite that was asked for and isn't in the Outbox is off, and the move to the second call that came with it (movedBack). Its words stay. */
  #uninvited({ inviteAsked, ...c }: Candidate): Candidate {
    if (!inviteAsked) return c;
    const back = movedBack(c, Date.parse(inviteAsked.at), Date.now());
    return { ...c, ...keepWords(inviteAsked), ...(back.length && { happened: withHappened(c.happened, back) }) };
  }
  /** The person's newest word counts, here and in askReject: what they asked for before, and isn't in the Outbox yet, is off. An invite's words stay. */
  /** `standard`: the file's own words, which the person said yes to by asking for them. */
  #inviting(c: Candidate, { text, subject, standard }: { text: string; subject?: string; standard?: true }, at: string): Candidate {
    const waits = c.interview && !c.interview.sentAt;
    if (waits || c.inviteAsked) throw no(`${candidateLabel(c)} was invited already${waits && c.interview ? ` (${c.interview.outbox} in the Outbox)` : ""}.`, "already");
    const { to } = interviewDraft(c, {});
    if (!to) throw no(`${candidateLabel(c)} has no mail, chat or address to reply to.`, "no-address");
    const { rejection, stopAt, inviteWords: _, ...rest } = c;
    return { ...rest, refused: without(c.refused, "reject", "invite"), ...(rejection?.outbox && { rejection }), ...stopFor({ rejection: rejection?.outbox ? rejection : undefined }, stopAt), inviteAsked: { at, to, ...(subject?.trim() && { subject: subject.trim() }), text, ...(standard && { standard }) } };
  }

  /** A yes: to the first call, after screening, or to the second, after the first. `words`: the person's own; without, the file's. */
  next(key: string, words?: { text: string; subject?: string }): Candidate {
    const was = this.get(key);
    const second = spotOf(was) === "first";
    // One time for both: if the invite can't be sent, that move is undone with it (#uninvited).
    const at = new Date().toISOString();
    const c = second ? this.#with(was, [{ at, what: "second" }], "person") : was;
    const is = words ?? { ...interviewDraft(c, this.settings(), second || spotOf(c) === "second"), standard: true as const };
    return this.#save(this.#inviting(c, is, at));
  }

  /** What waits to go out to them, a no or an invite, is off. Whoever has it in the Outbox takes it back, and says so (withdrawn). */
  askStop(key: string): Candidate {
    const c = this.get(key);
    const waits = (c.rejection && !c.rejection.sentAt) || (c.interview && !c.interview.sentAt) || c.inviteAsked;
    if (!waits) throw no("Nothing waits to go out to them: it may have gone already.", "already");
    return this.#save({ ...c, refused: without(c.refused, "stop"), stopAt: new Date().toISOString() });
  }

  /** Where they belong, as a person says. */
  put(key: string, spot: Spot): Candidate {
    const c = this.get(key);
    const at = new Date().toISOString();
    if (spotOf(c) === spot) return c;
    if (spot !== "first" && spot !== "second") return this.stage(key, spot === "screening" ? (c.summary ? "screened" : "new") : spot, "person");
    const is = { ...c, ...(c.stage !== "interviewing" && moved(c, "interviewing", "person", at)) };
    return this.#save(spotOf(is) === spot ? is : this.#with(is, [{ at, what: spot }], "person"));
  }

  /** What happened with them (progress.ts), at once and in any order; told again, it is there once. */
  happened(key: string, more: readonly Happened[], by: HiringActor): Candidate {
    if (more.some((h) => (h.what === "requested" || h.what === "booked") && !h.start)) throw no("When is the call? A requested or booked one needs its start.", "invalid");
    const c = this.get(key);
    return this.#save(this.#with(c, notAhead(more, then()), by));
  }
  #with(was: Candidate, more: readonly Happened[], by: HiringActor): Candidate {
    const { stage, stageAt, ...rest } = afterIt(was, more);
    return { ...was, ...rest, ...(stage !== was.stage && { stage, stageAt, stageBy: by }) };
  }

  /** What a person asked can't be done: it no longer stands as asked, and the page says why. `at`: when they asked; one they asked since stays. A stop that came too late for what is in the Outbox still ends what they had asked for by then and never got there. */
  refused(key: string, what: HiringAsk, why: string, at?: string): Candidate {
    const c = this.get(key);
    const no = c.rejection?.outbox ? undefined : c.rejection?.requestedAt;
    const asked = { screen: c.screenRequestedAt, reject: no, invite: c.inviteAsked?.at, stop: c.stopAt }[what];
    if (!asked || (at !== undefined && at !== asked)) return c;
    const ends = (one: HiringAsk, since: string | undefined) => one === what || (what === "stop" && !!since && since <= asked);
    const is = ends("invite", c.inviteAsked?.at) ? this.#uninvited(c) : c;
    return this.#save({ ...is, ...(what === "screen" && { screenRequestedAt: undefined }), ...(what === "stop" && { stopAt: undefined }), ...(no && ends("reject", no) && { rejection: undefined }), refused: { ...c.refused, [what]: { why, at: new Date().toISOString() } } });
  }

  // ── The Outbox, as somebody says it ──

  /** Their rejection is in the Outbox: they move to Rejected once it is sent. `goesAt`: when it goes by itself; said again without, it waits for the person. */
  rejected(key: string, outbox: string, at?: string, goesAt?: string): Candidate {
    const { interview, ...rest } = this.get(key);
    const was = rest.rejection;
    if (was?.outbox === outbox) return was.goesAt === goesAt ? this.get(key) : this.#save({ ...this.get(key), rejection: { ...was, goesAt } });
    if (rest.inviteAsked) throw no(`The person wants them invited since. Withdraw ${outbox}.`, "changed");
    // An item taken for an invite that is their rejection: that record goes.
    return this.#save({ ...rest, refused: without(rest.refused, "reject", "invite"), ...(interview && interview.outbox !== outbox && { interview }), rejection: { ...(was?.requestedAt && { requestedAt: was.requestedAt }), outbox, at: then(at), ...(goesAt && { goesAt }) } });
  }

  /** Their invite is in the Outbox: they move to Interviewing once it is sent, and whoever sends it says with happened that they were invited. */
  invited(key: string, outbox: string, at?: string, goesAt?: string): Candidate {
    const { inviteAsked, ...c } = this.get(key);
    if (c.interview?.outbox === outbox) return c.interview.goesAt === goesAt ? this.get(key) : this.#save({ ...this.get(key), interview: { ...c.interview, goesAt } });
    if (!inviteAsked && c.rejection?.requestedAt && !c.rejection.outbox) throw no(`The person wants them rejected since. Withdraw ${outbox}.`, "changed");
    return this.#save({ ...c, ...keepWords(inviteAsked), refused: without(c.refused, "reject", "invite"), interview: { outbox, at: then(at), ...(goesAt && { goesAt }) } });
  }

  /** An item that was theirs went out. One that is neither their rejection nor their invite moves nobody: a no must never read as a yes. */
  sent(key: string, outbox: string, by: HiringActor, when?: string): Candidate {
    const at = then(when);
    const c = this.get(key);
    if (c.rejection?.outbox === outbox) return c.rejection.sentAt ? c : this.#save({ ...c, ...stopFor({ interview: c.interview, inviteAsked: c.inviteAsked }, c.stopAt), rejection: { ...c.rejection, goesAt: undefined, sentAt: at }, ...(OPEN_STAGES.includes(c.stage) && moved(c, "rejected", by, at)) });
    if (c.interview?.outbox !== outbox) throw no(`${outbox} is neither their rejection nor their invite here. Say which it is first: rejected or invited.`, "not-theirs");
    return c.interview.sentAt ? c : this.#save({ ...c, ...stopFor({ rejection: c.rejection, inviteAsked: c.inviteAsked }, c.stopAt), inviteWords: undefined, interview: { ...c.interview, goesAt: undefined, sentAt: at }, ...(HIRING_WAITING.has(c.stage) && moved(c, "interviewing", by, at)) });
  }

  /** An item that was theirs was taken back, or dropped, before it went: another can be asked for. None: what was asked for before the stop, and never got there, is off. `past`: an invite that went, and counts no more. */
  withdrawn(key: string, outbox?: string, past = false): Candidate {
    const was = this.get(key);
    if (!outbox && !was.stopAt) return was;
    const since = (at: string | undefined) => !!at && !!was.stopAt && at > was.stopAt;
    const { rejection, interview, inviteAsked, stopAt, ...c } = outbox || since(was.inviteAsked?.at) ? was : this.#uninvited(was);
    const off = (r: { requestedAt?: string; outbox?: string; sentAt?: string } | undefined) => !!r && r.outbox === outbox && !r.sentAt && (!!outbox || !since(r.requestedAt));
    const no = past || !off(rejection) ? rejection : undefined;
    const invite = (past && interview?.outbox === outbox) || off(interview) ? undefined : interview;
    const stop = outbox && stopFor({ rejection: no, interview: invite, inviteAsked }, stopAt);
    return this.#save({ ...c, ...(no && { rejection: no }), ...(invite && { interview: invite }), ...stop, ...(inviteAsked && { inviteAsked }) });
  }

  // ── All of it ──

  head(): Head {
    return { hiring: 1, roles: this.roles(), rolesSync: this.rolesSync(), rolesAsked: this.rolesAsked(), settings: this.settings(), lastKey: this.#meta<number>("lastKey") ?? 0 };
  }
  keys = () => this.#sql(`SELECT key FROM hiring_candidates ORDER BY n`).map((r) => String(r.key));
  /** undefined: they were taken out since. */
  one(key: string): One | undefined {
    if (!this.has(key)) return undefined;
    return { candidate: this.get(key), refs: this.#sql(`SELECT ref FROM hiring_refs WHERE key = ? ORDER BY ref`, key).map((r) => String(r.ref)), github: this.github(key) };
  }

  /** Nobody was ever added, and nothing was set. What an import has sent so far doesn't count. */
  empty = () => ["hiring_candidates", "hiring_roles", "hiring_refs", "hiring_meta WHERE k NOT LIKE 'in:%' AND k NOT LIKE 'drop:%'"].every((rows) => !this.#sql(`SELECT 1 FROM ${rows} LIMIT 1`).length);

  /** Bytes that aren't all here yet, by their blob's key: a file somebody sent, or an import's ROWS (files.ts). */
  coming = (blob: string) => this.#meta<Coming>(`in:${blob}`);
  setComing = (blob: string, is: Coming | undefined) => this.#setMeta(`in:${blob}`, is);
  allComing = () => this.#sql(`SELECT k, v FROM hiring_meta WHERE k LIKE 'in:%'`).map((r) => ({ blob: String(r.k).slice("in:".length), ...(JSON.parse(String(r.v)) as Coming) }));

  /** An import's candidates wait in a table of their own until all of them are read. */
  clearWaiting() {
    this.#sql(`DELETE FROM hiring_import`);
  }
  wait({ candidate, refs, github }: One) {
    const c = { ...candidate, firstAt: atFirst(candidate) };
    this.#sql(`INSERT INTO hiring_import (key, n, email, stage, data, created_at, refs, github) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, c.key, Number(c.key.slice(3)), norm(c.email) ?? null, c.stage, JSON.stringify(c), c.createdAt, JSON.stringify(refs), github ? JSON.stringify(github) : null);
  }
  /** Those that wait come into the file, which is empty, with the rest of it. The bytes of their files are here; what else came with them has to go. */
  load({ roles, rolesSync, rolesAsked, settings, lastKey }: Head) {
    // One after another: all at once, the file would hold each of them twice, and it has room for 256 MB.
    for (const { key } of this.#sql(`SELECT key FROM hiring_import ORDER BY n`)) {
      this.#sql(`INSERT INTO hiring_candidates (key, n, email, stage, data, created_at) SELECT key, n, email, stage, data, created_at FROM hiring_import WHERE key = ?`, key);
      this.#sql(`INSERT INTO hiring_refs (ref, key) SELECT r.value, i.key FROM hiring_import i, json_each(i.refs) r WHERE i.key = ?`, key);
      this.#sql(`INSERT INTO hiring_meta (k, v) SELECT 'github:' || key, github FROM hiring_import WHERE key = ? AND github IS NOT NULL`, key);
      this.#sql(`DELETE FROM hiring_import WHERE key = ?`, key);
    }
    for (const r of roles) this.#sql(`INSERT INTO hiring_roles (id, data, open, first_at) VALUES (?, ?, ?, ?)`, r.id, JSON.stringify(r), r.open ? 1 : 0, r.firstSeenAt);
    this.#setMeta("roles", rolesSync);
    this.#setMeta("rolesAsked", rolesAsked);
    this.setSettings(settings);
    this.#setMeta("imported", lastKey);
    this.#setMeta("lastKey", Math.max(lastKey, Number(this.#sql(`SELECT max(n) AS n FROM hiring_candidates`)[0]?.n ?? 0)));
    for (const { blob } of this.allComing()) {
      this.setComing(blob, undefined);
      if (!this.holderOf(blob)) this.toDrop(blob);
    }
  }

  // ── Files and removal ──

  /** Whose file it is. */
  holderOf(attachment: string): { candidate: Candidate; file: HiringFile } | undefined {
    for (const row of this.#sql(`SELECT data FROM hiring_candidates WHERE instr(data, ?) > 0`, JSON.stringify(attachment))) {
      const candidate = this.#parse(row);
      const file = candidate.files.find((f) => f.attachment === attachment);
      if (file) return { candidate, file };
    }
    return undefined;
  }

  /** Bytes that have to go, unless a candidate has them by then. */
  toDrop = (attachment: string) => this.#setMeta(`drop:${attachment}`, true);
  dropped = (attachment: string) => this.#setMeta(`drop:${attachment}`, undefined);
  drops = () => this.#sql(`SELECT k FROM hiring_meta WHERE k LIKE 'drop:%'`).map((r) => String(r.k).slice("drop:".length));

  /** Everything kept of them goes, but that their key was given. */
  remove(key: string): string {
    const c = this.get(key);
    for (const f of c.files) if (f.attachment) this.toDrop(f.attachment);
    for (const { blob, key: whose } of this.allComing()) if (whose === c.key) (this.setComing(blob, undefined), this.toDrop(blob));
    this.#sql(`DELETE FROM hiring_candidates WHERE key = ?`, c.key);
    this.#sql(`DELETE FROM hiring_refs WHERE key = ?`, c.key);
    this.#setMeta(`github:${c.key}`, undefined);
    this.#setMeta(`gone:${c.key}`, true);
    return c.key;
  }
}
