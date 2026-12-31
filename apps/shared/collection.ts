// A collection of activities, one file: each has a life of its own, apart from any chat, and one LiveWorker holds them all.
// An app says what its kind is and what can be done with one (collection()); the page's state and commands, the agents'
// tools and their event come from that.
//
// How the data is kept is a contract without versions, so every file of every build stays readable:
//   - An activity is its envelope (Envelope), which is all that a list or a host reads, and `data`, an open record. A write
//     merges into `data` and keeps the names it doesn't know. A name never changes what it means: a new meaning gets a new
//     name. The app reads `data` through one function that takes any of it missing.
//   - Each change writes one fact with it, in one transaction. Facts are only ever added, until the activity is deleted:
//     then nothing of it stays but one fact, that its id was deleted, by whom and when.
//   - An activity is open until it ended. Open, it waits on somebody for something; with no `waits`, nobody has it.
//   - `uid` is the activity's for good, wherever it is kept. `id` is its short name in this file: the file's link, "#" and
//     the id is its address, which the page follows (use-open-activity.ts).
import { resource } from "@assistant-ui/tap";
import { canWrite, fileEvents, statewireFile, type AltoClaims, type FileEvents } from "@alto-os/sdk/statewire";
import { Here, type OpenIn } from "alto-ui/here-host";
import { useEffect, useState } from "react";
import { StatewireReject, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { tool, useMcpEvent, useMcpServer } from "statewire/mcp";
import { statewireApp, type Atomic } from "./statewire-app";
import { wholeCommands } from "./whole-commands";

export type Data = Record<string, unknown>;
/** `on`: a member's id, or "agent". `what`: in at most 60 characters or so. */
export type Waits = { on: string; what: string; since: number; due?: number };
/** `agent`: one did it for the person. */
export type By = { user: string; agent?: true };
export type Envelope = { id: string; kind: string; title: string; waits: Waits | null; ended: { at: number; by: By; outcome: string } | null; rev: number; updated: number };
/** `rev`: the activity's after it. `request`: the caller's own name for the call, which counts once. */
export type Fact = { activity: string; n: number; rev: number; at: number; by: By; request?: string; name: string; data: Data };
type Kept = Envelope & { uid: string; created: number; data: Data };
export type Whole = Kept & { facts: Fact[] };

/** What an action takes, by name: words, all of it. */
type Input = Record<string, { description: string; maxLength?: number; enum?: string[]; optional?: true }>;
type Action = {
  description: string;
  input: Input;
  /** Only a person does this, on the page: no agent is offered it, and none gets to it. */
  person?: true;
  /** Why it can't be done now. */
  refuse?(data: Data, agent: boolean): string | undefined;
  /** What it changes. Without `waits` that stays as it is, and `outcome` ends the activity. */
  run(input: Record<string, string>, activity: { data: Data; waits: Waits | null; owner: string; now: number }): { title?: string; data?: Data; waits?: Omit<Waits, "since">; outcome?: string; fact: Data };
};
/** `add` makes an activity, and gives its title. */
type Definition = { name: string; kind: string; instructions: string; actions: { add: Action } & Record<string, Action> };

export type State = { activities: Envelope[]; here: OpenIn[] };
type How = { request?: string; rev?: number; agent?: boolean };
/** Its short name in this file, or the name it has everywhere. Another file has an A-3 too, so whoever can't tell which file is open, such as a card, names it by `uid` alone. */
type Which = string | { uid: string };
export type Commands = {
  /** `rev`: the one the caller saw; refused where it is another by now. The same `request` again does nothing and answers its fact. */
  act(name: string, id: Which | null, input: Data, how?: How): Fact & { repeated?: true };
  read(id: string): Whole;
  /** Takes an activity and its facts out for good. */
  remove(id: string): { removed: string };
};

/** The ended ones a page starts with, the newest. An agent's list has them all. */
const ENDED = 100;
const PAGE = 100;
const FACTS = 50;
const NUMBER = "CAST(substr(id, 3) AS INTEGER)";

type Query = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

const envelopeOf = (row: Record<string, unknown>) => ({ ...row, waits: JSON.parse(String(row.waits)), ended: JSON.parse(String(row.ended)) }) as Envelope;
const factOf = ({ request, ...row }: Record<string, unknown>) => ({ ...row, by: JSON.parse(String(row.by)), ...(request !== null && { request }), data: JSON.parse(String(row.data)) }) as Fact;

class Rows {
  readonly #sql: Query;

  constructor(sql: Query) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS activities (id TEXT PRIMARY KEY, uid TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, title TEXT NOT NULL, data TEXT NOT NULL, waits TEXT, ended TEXT, rev INTEGER NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS facts (n INTEGER PRIMARY KEY AUTOINCREMENT, activity TEXT NOT NULL, rev INTEGER NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL, request TEXT UNIQUE, name TEXT NOT NULL, data TEXT NOT NULL)`);
    sql(`CREATE INDEX IF NOT EXISTS facts_of ON facts (activity, n)`);
  }

  list(where: string, ...bindings: unknown[]): Envelope[] {
    return this.#sql(`SELECT id, kind, title, waits, ended, rev, updated FROM activities WHERE ${where}`, ...bindings).map(envelopeOf);
  }
  get(which: Which): Kept | undefined {
    const [row] = typeof which === "string" ? this.#sql(`SELECT * FROM activities WHERE id = ?`, which) : this.#sql(`SELECT * FROM activities WHERE uid = ?`, String(which.uid));
    return row && { ...(envelopeOf(row) as Kept), data: JSON.parse(String(row.data)) };
  }
  put(a: Kept) {
    const json = (value: unknown) => value && JSON.stringify(value);
    this.#sql(
      `INSERT INTO activities (id, uid, kind, title, data, waits, ended, rev, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET title = excluded.title, data = excluded.data, waits = excluded.waits, ended = excluded.ended, rev = excluded.rev, updated = excluded.updated`,
      a.id, a.uid, a.kind, a.title, JSON.stringify(a.data), json(a.waits), json(a.ended), a.rev, a.created, a.updated,
    );
  }
  /** Never one that was deleted: its fact stays. */
  nextId(): string {
    return `A-${Number(this.#sql(`SELECT max(CAST(substr(activity, 3) AS INTEGER)) AS n FROM facts`)[0]!.n) + 1}`;
  }
  remove(id: string) {
    this.#sql(`DELETE FROM activities WHERE id = ?`, id);
    this.#sql(`DELETE FROM facts WHERE activity = ?`, id);
  }

  addFact(f: Omit<Fact, "n">): Fact {
    return factOf(this.#sql(`INSERT INTO facts (activity, rev, at, by, request, name, data) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *`, f.activity, f.rev, f.at, JSON.stringify(f.by), f.request ?? null, f.name, JSON.stringify(f.data))[0]!);
  }
  /** The last ones, oldest first. */
  facts(activity: string, most: number): Fact[] {
    return this.#sql(`SELECT * FROM facts WHERE activity = ? ORDER BY n DESC LIMIT ?`, activity, most).map(factOf).reverse();
  }
  asked(request: string): Fact | undefined {
    return this.#sql(`SELECT * FROM facts WHERE request = ?`, request).map(factOf)[0];
  }
}

const no = (message: string, code: string, payload?: unknown) => new StatewireReject(message, { code, payload });

/** What was sent, held to what the action takes: a page's call comes past the tools' own check. */
function checked(input: Input, sent: Data): Record<string, string> {
  return Object.fromEntries(
    Object.entries(input).flatMap(([name, { maxLength, enum: one, optional }]) => {
      const value = sent[name] ?? "";
      if (typeof value !== "string" || (one && !one.includes(value))) throw no(`${name} is ${one ? `one of ${one.join(", ")}` : "text"}.`, "invalid");
      if (maxLength && value.length > maxLength) throw no(`${name} is at most ${maxLength} characters.`, "too-long");
      if (value.trim()) return [[name, value.trim()]];
      if (optional) return [];
      throw no(`Say its ${name}.`, "empty");
    }),
  );
}

/** An action's input as a tool's, with what every action takes. */
const parametersOf = (input: Input, isNew: boolean) => ({
  type: "object" as const,
  properties: {
    ...(!isNew && { id: { type: "string", description: "Which one, as A-3." }, rev: { type: "integer", description: "The rev you saw: refused where somebody has changed it since." } }),
    ...Object.fromEntries(Object.entries(input).map(([name, { optional, ...property }]) => [name, { type: "string", ...property }])),
    request: { type: "string", maxLength: 128, description: "Your own name for this call. Sent again with the same one, it is done once." },
  },
  required: [...(isNew ? [] : ["id"]), ...Object.keys(input).filter((name) => !input[name]!.optional)],
  additionalProperties: false,
});

type File = { rows: Rows; events: FileEvents; atomic: Atomic };
/** What this reads of env.alto. */
type Platform = { alto: { caller(): object | undefined; origins?: readonly string[]; instance: { owner: string } } };

const CollectionHost = resource(({ file, of, owner }: { file: File; of: Definition; owner: string }) => {
  const { rows } = file;
  const [state, ctl] = useStatewireState<State>(() => ({ activities: [...rows.list(`ended IS NULL ORDER BY ${NUMBER}`), ...rows.list(`ended IS NOT NULL ORDER BY updated DESC LIMIT ?`, ENDED)], here: [] }));
  const [here] = useState(() => new Here((now) => void (state.here = now)));
  const changed = useMcpEvent({ description: "Something was done with one, on the page or by an agent: `fact` is its name and who did it. show has the rest, unless it was deleted.", payload: { type: "object", properties: { id: { type: "string" }, uid: { type: "string" }, waits: {}, ended: { type: "boolean" }, fact: { type: "object", properties: { name: { type: "string" }, by: { type: "object" } } } }, required: ["id", "uid", "waits", "ended", "fact"] } });
  const { emit } = changed;
  useEffect(() => file.events.attach({ changed: emit }), [file, emit]);

  const whole = (which: Which): Whole => {
    const one = which ? rows.get(which) : undefined;
    if (!one) throw no(typeof which === "string" ? `There is no ${which} here.` : "It isn't in this file.", "not-found");
    return { ...one, facts: rows.facts(one.id, FACTS) };
  };

  /** Events go to every listener and are kept apart from the activity, so nothing that somebody wrote is in one. */
  const tell = ({ id, uid }: { id: string; uid: string }, waits: Waits | null, ended: boolean, name: string, by: By, caller: StatewireHost.Caller) => file.events.emit("changed", { id, uid, waits, ended, fact: { name, by } }, caller, { tool: "show", args: { id } });

  const commands = useStatewireCommands(wholeCommands(file, ctl, {
    read: whole,
    // No tool calls it, so only a person on the page does (fromPage).
    remove(id: string) {
      if (!canWrite(this)) throw no("Only the file's owner and editors do this.", "forbidden");
      const { rev, uid } = whole(id);
      const by: By = { user: this.caller.auth ?? "" };
      rows.remove(id);
      rows.addFact({ activity: id, rev: rev + 1, at: Date.now(), by, name: "deleted", data: {} });
      state.activities = state.activities.filter((a) => a.id !== id);
      tell({ id, uid }, null, false, "deleted", by, this.caller);
      return { removed: id };
    },
    /** `agent`: the tools' call. The page is the only one that gets here without it (fromPage). */
    act(name: string, id: Which | null, sent: Data, { request, rev, agent = false }: How = {}) {
      if (!canWrite(this)) throw no("Only the file's owner and editors do this.", "forbidden");
      const action = Object.hasOwn(of.actions, name) ? of.actions[name]! : undefined;
      if (!action) throw no(`There is no ${name}.`, "not-found");
      if (action.person && agent) throw no(`Only a person does ${name}, on the page.`, "person-only");
      if (request !== undefined && (typeof request !== "string" || !request || request.length > 128)) throw no("request is 1 to 128 characters.", "invalid");
      const was = name === "add" ? undefined : whole(id!);
      const before = request && rows.asked(request);
      if (before) {
        if (before.name !== name || (was && before.activity !== was.id)) throw no(`This request already recorded ${before.name} on ${before.activity}.`, "request-used");
        return { ...before, repeated: true as const };
      }
      if (was?.ended) throw no(`${was.id} has ended: ${was.ended.outcome}.`, "ended");
      if (was && rev !== undefined && rev !== was.rev) {
        const { by, name: did, at } = was.facts.at(-1)!;
        throw no(`Not done: ${by.agent ? "an agent" : "somebody"} did "${did}" on it since. Look at it again.`, "changed", { by, name: did, at });
      }
      const why = action.refuse?.(was?.data ?? {}, agent);
      if (why) throw no(why, "refused");

      const at = Date.now();
      const by: By = { user: this.caller.auth ?? "", ...(agent && { agent: true }) };
      const { title, data, waits, outcome, fact } = action.run(checked(action.input, sent ?? {}), { data: was?.data ?? {}, waits: was?.waits ?? null, owner, now: at });
      const envelope: Envelope = {
        id: was?.id ?? rows.nextId(),
        kind: of.kind,
        title: title ?? was?.title ?? "",
        waits: outcome ? null : waits ? { ...waits, since: at } : (was?.waits ?? null),
        ended: outcome ? { at, by, outcome } : null,
        rev: (was?.rev ?? 0) + 1,
        updated: at,
      };
      const uid = was?.uid ?? crypto.randomUUID();
      rows.put({ ...envelope, uid, created: was?.created ?? at, data: { ...was?.data, ...data } });
      const done = rows.addFact({ activity: envelope.id, rev: envelope.rev, at, by, request, name, data: fact });
      const i = state.activities.findIndex((a) => a.id === envelope.id);
      state.activities[i < 0 ? state.activities.length : i] = envelope;
      tell({ id: envelope.id, uid }, envelope.waits, !!outcome, name, by, this.caller);
      return done;
    },
  }));

  const offered = Object.entries(of.actions).filter(([, action]) => !action.person);
  const mcp = useMcpServer({
    name: of.name,
    instructions: of.instructions,
    tools: {
      list: tool({
        description: `The ${of.kind}s, oldest first, ${PAGE} at a time: each one's title, what it waits for and on whom (a member's id, or "agent"), and how it ended. No waits and not ended: nobody has it. \`more\`, where there are more: pass it as after.`,
        parameters: { type: "object", properties: { open: { type: "boolean", description: "Only the open ones, or with false only the ended." }, waits_on: { type: "string", description: 'Only what waits on this member\'s id, or on "agent".' }, after: { type: "string" } }, additionalProperties: false },
        annotations: { readOnlyHint: true },
        execute: ({ open, waits_on, after }) => {
          const found = rows.list(`${NUMBER} > CAST(substr(?, 3) AS INTEGER) AND (? IS NULL OR (ended IS NULL) = ?) AND (? IS NULL OR json_extract(waits, '$.on') = ?) ORDER BY ${NUMBER} LIMIT ?`, after ?? "", open === undefined ? null : Number(open), Number(open ?? 0), waits_on ?? null, waits_on ?? null, PAGE + 1);
          const activities = found.slice(0, PAGE);
          return { activities, ...(found.length > PAGE && { more: activities.at(-1)!.id }) };
        },
      }),
      show: tool({
        description: `One ${of.kind}, whole: its data, the last ${FACTS} things done with it, oldest first, and \`next\`, the tools you may use on it now. \`address\` goes after the file's link, and \`uid\` names it in a card.`,
        parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
        annotations: { readOnlyHint: true },
        execute: ({ id }, { caller }) => {
          const one = whole(id);
          const may = !one.ended && canWrite((caller.claims as AltoClaims).roles);
          return { ...one, address: `#${one.id}`, next: may ? offered.filter(([name, action]) => name !== "add" && !action.refuse?.(one.data, true)).map(([name]) => name) : [] };
        },
      }),
      ...Object.fromEntries(
        offered.map(([name, { description, input }]) => [
          name,
          tool({
            description,
            parameters: parametersOf(input, name === "add"),
            execute: (args: Data, { caller }) => {
              const { id = null, request, rev, ...sent } = args as Data & How & { id?: string };
              return commands.as(caller).act(name, id, sent, { request, rev, agent: true });
            },
          }),
        ]),
      ),
    },
    events: { changed },
    eventStore: file.events.store,
  });
  return {
    state,
    commands,
    mcp,
    contextChanged: (_protocol: string, said: Readonly<Record<string, unknown>>, attach: StatewireHost.Attach) => here.came(said, attach, canWrite((attach.caller.claims as AltoClaims).roles)),
    detached: (attach: StatewireHost.Attach) => here.left(attach),
  };
});

/** All that the platform says of a page's person. Whatever else it says of a caller (via, agent, session, client...) is no page's. */
const PERSON = new Set(["user", "roles", "role", "until"]);
/** Whether this comes from the app's page, with a person at it: by what the platform says of the caller, and from an origin of its own. A via the runtime doesn't know is only in the header. */
function fromPage({ alto }: Platform, request: Request): boolean {
  const caller = alto.caller();
  const origin = request.headers.get("origin");
  return !!caller && "user" in caller && !request.headers.has("x-alto-via") && Object.keys(caller).every((name) => PERSON.has(name)) && !!origin && !!alto.origins?.includes(origin);
}

/** The app's LiveWorker. Agents come in at /mcp alone: every other door, where a person's own actions are, is the page's. */
export const collection = (of: Definition) =>
  statewireApp(
    (query, sql, atomic): File => ({ rows: new Rows(query), events: fileEvents(sql), atomic }),
    (file, env, sql) => {
      const serve = statewireFile(() => CollectionHost({ file, of, owner: (env as Platform).alto.instance.owner }), env, sql);
      return async (request) =>
        new URL(request.url).pathname === "/mcp" || fromPage(env as Platform, request) ? serve(request) : Response.json({ error: "page-only", message: "Only the app's page comes in here. Agents use the file's MCP server (/mcp)." }, { status: 403 });
    },
  );
