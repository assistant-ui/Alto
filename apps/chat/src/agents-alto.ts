// The person's own computers and their agents' conversations, as Alto's shell gives them to Chat (agents.ts):
// alto.experimental.hosts lists the computers and carries a line to one, on which its harness-launcher answers the queries
// "threads", "thread" and "agents" (@statewire/query). Where Alto doesn't offer it, there are no computers, and nothing of it shows. What
// comes is kept in this page's memory alone, and only while it is shown. What the person writes goes to Alto, which signs it.
import { alto } from "@alto-os/sdk";
import type { Agent, Answer, Message, Older, Source, Thread, ThreadHead } from "./agents";

const { hosts } = alto.experimental;

/** What harness-launcher answers "thread" with: an older one says nothing of what it takes, which is nothing. */
type Told = Omit<Pick<Thread, "id" | "harness" | "status"> & Partial<Thread>, "messages" | "older"> & { messages: (Message | Gap)[] };
/** A place in a long conversation where messages are missing, as Query puts it among them. */
type Gap = { readonly count: number; readonly loading: boolean; readonly load: (from?: "start" | "end") => void };

/** Alto may list them again in a while; for any other reason it won't. */
const PASSES = new Set(["try-again", "too-many"]);
const AGAIN_MS = 30_000;
/** A computer's refusals that end as the person changes something there: it is asked again, so that what they did shows by itself. */
const FIXED_THERE = new Set(["not-paired", "not-allowed", "needs-update"]);
const FIXED_MS = 10_000;
/** An answer takes a second or two, and some more while a computer connects anew. */
const SILENT_MS = 12_000;
const READ_ONLY: Pick<Thread, "can" | "mode" | "queued"> = { can: { send: false, interrupt: false, answer: false, model: false }, mode: "acts on its own", queued: [] };
const EMPTY: Thread = { id: "", title: "", harness: "", status: "idle", messages: [], ...READ_ONLY };

/** The messages that are here, and beside them where some are missing. */
function whole({ messages: all, ...about }: Told): Thread {
  const messages: Message[] = [];
  const older: Older[] = [];
  let gap: Gap | undefined;
  for (const m of all) {
    if ("load" in m) {
      gap = m;
      continue;
    }
    if (gap) older.push({ before: m.id, count: gap.count, loading: gap.loading, load: gap.load });
    gap = undefined;
    messages.push(m);
  }
  return { title: "", ...READ_ONLY, ...about, messages, ...(older.length && { older }) };
}

/** Asks `host` one thing, until what it gives back is called. */
function ask<Data>(host: string, name: string, tell: (now: Answer<Data>) => void, params?: Record<string, unknown>): () => void {
  let stop = () => {};
  let over = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  void Promise.all([import("@statewire/query"), import("statewire")]).then(([{ StatewireQueryClient }, { StatewireWebsocket }]) => {
    /** `refused`: it was, and that stands until something else is known. */
    const begin = (refused = false) => {
      if (over) return;
      if (refused && document.hidden) return void (timer = setTimeout(begin, FIXED_MS, true));
      const client = new StatewireQueryClient<any>({ transport: StatewireWebsocket({ url: "https://host.invalid/", webSocket: hosts.webSocket(host) }) });
      const query = client.query(name, params);
      let done = false;
      // It goes on trying by itself, but the person hears that nobody answers.
      let silent = false;
      const quiet = setTimeout(() => ((silent = true), tell({ status: "loading", silent: true })), SILENT_MS);
      const look = () => {
        const now = query.getSnapshot() as Answer<Data>;
        if (done || ((refused || silent) && now.status === "loading")) return;
        if (now.status !== "loading") clearTimeout(quiet);
        const again = now.status === "ended" && FIXED_THERE.has(now.reason);
        if (again) timer = setTimeout(() => (stop(), (stop = () => {}), begin(true)), FIXED_MS);
        done = again;
        tell(now);
      };
      const off = query.subscribe(look);
      stop = () => (clearTimeout(quiet), off(), client.dispose());
      look();
    };
    begin();
  });
  return () => ((over = true), clearTimeout(timer), stop());
}

export const fromAlto: Source = {
  hosts(tell) {
    let stop = () => {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    const watch = () => {
      stop = hosts.watch(tell, ({ code }) => {
        if (PASSES.has(code)) timer = setTimeout(watch, AGAIN_MS);
        else tell([]);
      });
    };
    watch();
    return () => (clearTimeout(timer), stop());
  },
  agents: (host, tell) =>
    ask<{ agents: Agent[]; asking?: true }>(host, "agents", (now) => tell(now.status === "ended" && now.reason === "unknown-query" ? { ...now, message: "Update Alto's program on that host to start agents there from here." } : now)),
  threads(host, tell) {
    let newest: (() => void) | undefined;
    /** How many were missing as they were last asked for: a page that brought none isn't asked for again. */
    let asked: number | undefined;
    const end = ask<{ threads: (ThreadHead | Gap)[] }>(host, "threads", (now) => {
      // Its program is from before there was a list: the newest one, which it does tell.
      if (now.status === "ended" && now.reason === "unknown-query")
        newest ??= fromAlto.thread(host, ({ data, ...of }) => {
          if (of.status === "loading") tell({ status: "loading" });
          else if (of.status === "ended") tell(of);
          else tell({ status: of.status, data: { threads: data!.id ? [{ id: data!.id, title: data!.title, harness: data!.harness, status: data!.status, waitsUntil: data!.waitsUntil, at: data!.messages.findLast((m) => m.at)?.at }] : [] } });
        });
      else if (!now.data) tell(now);
      else {
        // The list comes in pages, the newest first, and there are some hundred at most: all of them.
        const threads: ThreadHead[] = [];
        for (const t of now.data.threads) {
          if (!("load" in t)) threads.push(t);
          else if (!t.loading && t.count !== asked) (asked = t.count), t.load("start");
        }
        tell({ status: now.status, data: { threads } });
      }
    });
    return () => (end(), newest?.());
  },
  thread: (host, tell, id) =>
    ask<Told>(host, "thread", (now) => {
      // Without an id it is the newest, which shows by itself once an agent there has one.
      if (now.status === "ended" && now.reason === "no-conversation" && !id) tell({ status: "live", data: EMPTY });
      else tell(now.data ? { status: now.status, data: whole(now.data) } : now);
      // As trees, for transcript.tsx to draw: a host that makes none answers without `tree`.
    }, { trees: true, ...(id && { id }) }),
  start: hosts.start,
  send: hosts.send,
  interrupt: hosts.interrupt,
  hide: hosts.hide,
  // Not before the computer can change it between two turns.
  set: () => Promise.reject(Object.assign(new Error("Alto can't change the model of a conversation that runs yet."), { code: "no-access" })),
};
