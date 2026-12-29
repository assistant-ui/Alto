// The runner's key proxy: what a craft run's Claude Code reaches Claude through, so the Anthropic key never enters a
// run. A craft run's builder studies a site anyone can name, which can steer it, and its Bash runs anything: whatever its
// user can read (its environment, /proc/<pid>/environ of its own processes) can leave with it. So a run gets a token of
// its own instead (issue), good only here, only within the run's budget of tokens, and only until the run ends
// (revoke). The proxy checks the token and the request's shape, swaps the token for the key, passes the request to
// Anthropic (or ANTHROPIC_BASE_URL's gateway) and its answer back byte for byte, and counts the run's tokens from each
// answer's usage. Plain node:http and node:https: undici's fetch decodes gzip but keeps content-encoding, and one fixed
// upstream needs no proxy package.
import { createHash, randomBytes } from "node:crypto";
import { createServer, request as httpRequest, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from "node:http";
import { request as httpsRequest } from "node:https";
import { pipeline } from "node:stream";
import { COUNT, MESSAGES, OUTPUT_RATE, charge, count, passed, rateOf, refuse, sent, shapeOf, tokenOf, usageTap, type Usage } from "./keyproxy-policy.ts";

/** What count_tokens takes of a Messages request: the rest (max_tokens, stream, metadata...) it would refuse. */
const COUNTED = ["model", "system", "messages", "tools", "tool_choice", "thinking"];
/** The only query Claude Code adds to MESSAGES or COUNT; anything else is 404. */
const QUERIES = new Set(["", "beta=true"]);
/** Requests of one run at once, and how many may wait behind them; past both, 429. */
const IN_FLIGHT = 4;
const QUEUED = 16;
/** A run's requests go at most one a PACE_MS after a burst of BURST; the rest wait their turn (count_tokens too). */
const PACE_MS = 1_000;
const BURST = 20;
/**
 * Requests refused for their shape before a run's token ends: Claude Code never sends one, and each costs the proxy a
 * parse of up to BODY_MAX on the loop every run shares, which no budget counts.
 */
const STRIKES = 3;
/**
 * Connections the proxy holds at once, and how long one may take to send its request: a connection costs nothing to
 * open. The cap is a backstop for memory: a runner runs one run at a time, so a run that holds them all locks out only
 * itself.
 */
const CONNECTIONS = 4_096;
const HEADERS_MS = 10_000;
/** The largest request body passed on: Anthropic's own limit for the Messages API. */
const BODY_MAX = 32 * 1024 * 1024;
/**
 * What a request nothing bills costs the run, a token per PARSE_BYTES of its body: a count_tokens request, and one
 * upstream refuses for itself. Anthropic bills neither, but the proxy parses each on the loop every run shares.
 */
const PARSE_BYTES = 30;
const SPENT = "This run has used its budget of tokens.";

/** What a request waiting to go upstream gets: a place in flight, or none (too many wait, or its client went). */
type Place = "go" | "full" | "gone";

/** A run's token's state. */
interface RunState {
  runId: number;
  budget: number;
  /**
   * Tokens counted so far, as they cost: input, cache writes (1-hour ones twice), output five times, and cache reads at a
   * tenth, a long Haiku prompt's five times, every step of a compacting request; and a request nothing bills, its parse.
   */
  used: number;
  /** Tokens held for requests in flight, which a request may not take the run past. */
  reserved: number;
  /**
   * The most an answer read from cache: about how much of the next request's prompt is read from cache again. The
   * largest, not the last: a small side request (a subagent's) would reset the main loop's.
   */
  cacheRead: number;
  inFlight: number;
  /** Requests waiting for one in flight to end, oldest first: each is handed a place. */
  queue: ((place: Place) => void)[];
  /** Requests in flight that wait for others' reservations to settle before they fit the budget. */
  settling: (() => void)[];
  /** Ends each request that has a place in flight, its answer included. */
  open: Set<() => void>;
  /** Its run ended: nothing more of it goes upstream. */
  revoked: boolean;
  /** Its key in the proxy's map (its token's hash), to end it by. */
  key: string;
  /** When its next request may go (a burst of BURST ahead at most). */
  paced: number;
  /** Requests refused for their shape so far. */
  strikes: number;
  spent: boolean;
  /** Whether the runner has been told its run is done with (onEnd). */
  done: boolean;
  onEnd: (why: "spent" | "struck") => void;
}

export interface KeyProxy {
  port: number;
  /**
   * A new token for run `runId`, good for `budget` tokens. `onEnd` is called once when the run is done with: its budget
   * spent (later requests get 402), or STRIKES requests refused for their shape (its token ends).
   */
  issue(runId: number, budget: number, onEnd: (why: "spent" | "struck") => void): string;
  /** Ends a token: what it has in flight is cut off, and what waits is refused. */
  revoke(token: string): void;
  /** The tokens a run's token has counted. */
  used(token: string): number;
  /** Stops listening and drops every connection, so nothing keeps the process up. */
  close(): Promise<void>;
}

/**
 * What the proxy knows of a request it passed on: the answer's status, its request-id, its usage so far, whether that's
 * all of it, and whether upstream ended the answer itself with its client still there (an `error` event mid-stream).
 */
type Answered = { status?: number; requestId?: string; usage?: Usage; final?: boolean; ended?: boolean };

const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const ok = (status: number | undefined) => status !== undefined && status >= 200 && status < 300;

/**
 * Starts the proxy on 127.0.0.1, on a port the system picks. `upstream` is Anthropic's API (or a gateway's, its path
 * kept), https or else on this machine, sent `apiKey` as x-api-key: it is required, as an upstream that takes a
 * request without one would let a run call it directly, past this proxy's budget. A request must name one of
 * `hosts(port)` as its Host: the address its run was given, so a page in the run's browser can't use it (no Origin
 * either), and a model `models` matches. `say` gets a line per request, never a header's value or a body.
 */
export async function startKeyProxy({ upstream, apiKey, hosts, models, say }: { upstream: string; apiKey: string; hosts: (port: number) => string[]; models: RegExp; say: (line: string) => void }): Promise<KeyProxy> {
  if (typeof apiKey !== "string" || !apiKey) throw new Error("The key proxy needs the API key it sends: without one, a run could call the upstream itself, past the proxy's budget.");
  const url = new URL(upstream);
  const local = url.hostname === "localhost" || url.hostname === "[::1]" || /^127\.\d+\.\d+\.\d+$/.test(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) throw new Error(`The key proxy's upstream is https, or http on this machine only: not ${url.protocol}//${url.host}.`);
  const base = url.origin + url.pathname.replace(/\/+$/, "");
  const send = url.protocol === "http:" ? httpRequest : httpsRequest;
  const runs = new Map<string, RunState>();
  let allowed = new Set<string>();

  /** Tells the runner, once, that `run` is done with and why. */
  const finish = (run: RunState, why: "spent" | "struck") => {
    if (run.done) return;
    run.done = true;
    run.onEnd(why);
  };
  const spend = (run: RunState) => {
    run.spent = true;
    finish(run, "spent");
  };
  /** Ends `run`'s token: what it has in flight is cut off, and what waits for a place is refused before it's sent. */
  const shut = (run: RunState) => {
    runs.delete(run.key);
    run.revoked = true;
    for (const end of run.open) end();
    for (const wake of run.settling.splice(0)) wake();
  };
  /** A place in flight for one of `run`'s requests, once one is free. */
  const enter = (run: RunState, res: ServerResponse): Promise<Place> => {
    if (run.inFlight < IN_FLIGHT) {
      run.inFlight++;
      return Promise.resolve("go");
    }
    if (run.queue.length >= QUEUED) return Promise.resolve("full");
    return new Promise((resolve) => {
      run.queue.push(resolve);
      res.on("close", () => {
        const i = run.queue.indexOf(resolve);
        if (i >= 0) run.queue.splice(i, 1);
        resolve("gone");
      });
    });
  };
  /** Hands a place in flight to the oldest request waiting, or frees it. */
  const leave = (run: RunState) => {
    const next = run.queue.shift();
    if (next) next("go");
    else run.inFlight--;
  };

  /**
   * Passes a request on and its answer back: the answer's status (none if it never came, its client gone first) and
   * the usage it gave. An upstream that can't be reached is a 502 Claude Code retries.
   */
  const forward = (res: ServerResponse, target: URL, headers: IncomingHttpHeaders, body: Buffer, counted: boolean) =>
    new Promise<Answered>((resolve) => {
      const up = send(target, { method: "POST", headers: sent(headers, body.length, apiKey) });
      let gone = false;
      let answered = false;
      res.on("close", () => {
        if (res.writableFinished) return;
        gone = true;
        up.destroy();
      });
      up.on("error", () => {
        if (answered) return;
        if (gone) return resolve({});
        refuse(res, 502, "api_error", "Claude's API couldn't be reached.", true);
        resolve({ status: 502 });
      });
      up.on("response", (answer) => {
        answered = true;
        const result: Answered = { status: answer.statusCode!, ...(typeof answer.headers["request-id"] === "string" && { requestId: answer.headers["request-id"] }) };
        res.writeHead(result.status!, answer.statusMessage, passed(answer.headers));
        const done = (error?: Error | null) => resolve(Object.assign(result, { ended: !error && !gone }));
        if (!counted || !ok(result.status)) return void pipeline(answer, res, done);
        const sse = String(answer.headers["content-type"]).startsWith("text/event-stream");
        pipeline(answer, usageTap(sse, (usage, final) => Object.assign(result, { usage, final })), res, done);
      });
      up.end(body);
    });

  /**
   * Upstream's count of a request's prompt (count_tokens, which costs nothing), from the fields it takes; undefined if
   * it can't be had within HEADERS_MS.
   */
  const counted = (headers: IncomingHttpHeaders, query: string, body: Buffer) =>
    new Promise<number | undefined>((resolve) => {
      const request = JSON.parse(body.toString()) as Record<string, unknown>;
      const asked = Buffer.from(JSON.stringify(Object.fromEntries(COUNTED.filter((k) => request[k] !== undefined).map((k) => [k, request[k]]))));
      const up = send(new URL(base + COUNT + (query && `?${query}`)), { method: "POST", timeout: HEADERS_MS, headers: sent(headers, asked.length, apiKey) });
      up.on("timeout", () => up.destroy());
      up.on("error", () => resolve(undefined));
      up.on("response", (answer) => {
        const chunks: Buffer[] = [];
        answer.on("data", (chunk: Buffer) => chunks.push(chunk));
        answer.on("error", () => resolve(undefined));
        answer.on("end", () => {
          let n: unknown;
          try {
            n = answer.statusCode === 200 && (JSON.parse(Buffer.concat(chunks).toString()) as { input_tokens?: unknown }).input_tokens;
          } catch {
            // Not JSON: no count.
          }
          resolve(typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : undefined);
        });
      });
      up.end(asked);
    });

  /**
   * Requests refused here, counted by who and why and said once a minute: a run (or anything else on the machine)
   * could otherwise fill the runner's log as fast as it can ask.
   */
  const refusals = new Map<string, number>();
  const sayRefusals = () => {
    for (const [why, n] of refusals) say(`${why} ${n} ${n === 1 ? "time" : "times"} in the last minute.`);
    refusals.clear();
  };
  setInterval(sayRefusals, 60_000).unref();

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const started = Date.now();
    const at = req.url!.indexOf("?");
    const path = at < 0 ? req.url! : req.url!.slice(0, at);
    const query = at < 0 ? "" : req.url!.slice(at + 1);
    const known = path === MESSAGES || path === COUNT;
    const log = (run: RunState | undefined, status: number | string) => {
      const why = `${run ? `Run ${run.runId}` : "Key proxy"}: proxy ${known ? path : "another path"} refused ${status}`;
      refusals.set(why, (refusals.get(why) ?? 0) + 1);
    };
    if (req.method !== "POST" || !known || !QUERIES.has(query)) return void (refuse(res, 404, "not_found_error", "Not found."), log(undefined, 404));
    if (req.headers.origin !== undefined || !allowed.has(String(req.headers.host).toLowerCase())) return void (refuse(res, 403, "permission_error", "Not from a page, and only at the address the run was given."), log(undefined, 403));
    const run = runs.get(hash(tokenOf(req.headers)));
    if (!run) return void (refuse(res, 403, "permission_error", "This token isn't one of a run here, or its run has ended."), log(undefined, 403));
    if (run.spent) return void (refuse(res, 402, "billing_error", SPENT), log(run, 402));
    const place = await enter(run, res);
    if (place === "full") refuse(res, 429, "rate_limit_error", `At most ${IN_FLIGHT} requests of a run at once, and ${QUEUED} waiting.`);
    if (place !== "go") return log(run, place === "full" ? 429 : "gone");
    let reservation = 0;
    /**
     * What the request could cost, with no cache discount: what it's charged if it's cut off before usage says. Set as
     * it's sent: unset, it never was.
     */
    let whole: (() => Promise<number>) | undefined;
    /** What its parse costs: what it's charged if nothing bills it. */
    let parse = 0;
    let model = "";
    let answered: Answered = {};
    let closed = false;
    let malformed = false;
    res.once("close", () => (closed = true));
    const end = () => res.destroy();
    run.open.add(end);
    try {
      const turn = Math.max(run.paced, Date.now() - BURST * PACE_MS);
      run.paced = turn + PACE_MS;
      if (turn > Date.now()) await new Promise((resolve) => setTimeout(resolve, turn - Date.now()));
      if (closed) return;
      // Its place may have come after its run ended (it waited behind requests revoke cut off): not even read. The
      // large parses a run gets for nothing are its strikes, and those it gives up on while they wait for its budget.
      if (run.revoked) return void (refuse(res, 403, "permission_error", "This token's run has ended."), (answered = { status: 403 }));
      if (Number(req.headers["content-length"]) > BODY_MAX) return void (refuse(res, 413, "request_too_large", "The request is over 32 MB."), (answered = { status: 413 }));
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req as AsyncIterable<Buffer>) {
        // Past the limit with no Content-Length: dropped (a request destroyed without an error waits for its socket).
        if ((size += chunk.length) > BODY_MAX) return void (req.socket.destroy(), (answered = { status: 413 }));
        chunks.push(chunk);
      }
      parse = Math.ceil(size / PARSE_BYTES);
      let shape: ReturnType<typeof shapeOf>;
      try {
        shape = shapeOf(path, req.headers, Buffer.concat(chunks), models);
      } catch {
        // Nested past what can be walked (a RangeError): refused for its shape too.
        shape = { refused: "The request is nested too deeply to check." };
      }
      if ("refused" in shape) return void (refuse(res, 400, "invalid_request_error", shape.refused), (answered = { status: 400 }), (malformed = true));
      const rate = rateOf(shape.model, shape.prompt);
      // What the largest answer read from cache is likely read again, at a tenth.
      const want = path === COUNT ? parse : rate * (Math.max(0, shape.prompt - run.cacheRead) + Math.ceil(run.cacheRead / 10) + OUTPUT_RATE * shape.maxTokens);
      // Past the budget only for what's in flight now: it waits for that to settle. Past it with nothing in flight: spent.
      while (run.used + run.reserved + want > run.budget) {
        if (run.spent || run.used + want > run.budget) {
          spend(run);
          return void (refuse(res, 402, "billing_error", SPENT), (answered = { status: 402 }));
        }
        await new Promise<void>((resolve) => run.settling.push(resolve));
        if (closed) return;
      }
      reservation = want;
      const { body, maxTokens } = shape;
      whole = async () => {
        const prompt = await counted(req.headers, query, body);
        return prompt === undefined ? rate * (shape.prompt + OUTPUT_RATE * maxTokens) : rateOf(model, prompt) * (prompt + OUTPUT_RATE * maxTokens);
      };
      model = shape.model;
      run.reserved += reservation;
      answered = await forward(res, new URL(base + path + (query && `?${query}`)), req.headers, shape.body, path === MESSAGES);
    } finally {
      run.open.delete(end);
      const { status, usage, final, ended } = answered;
      // As the answer said, once it said all or upstream ended it (an overload mid-stream, which Claude Code retries);
      // one cut off on the way (its client gone, its stream broken) at least all it could have cost, undiscounted and as
      // upstream counts its prompt (images and PDFs cost by their pixels and pages, not their bytes), so hanging up
      // before usage says costs no less; one refused here, or turned away upstream (429, 5xx, the proxy's own 502), not
      // at all. Sent and billed by nothing (count_tokens, or a 4xx upstream answers for the request itself): its parse.
      const seen = usage ? charge(usage, model) : 0;
      const unbilled = path === COUNT || (status !== undefined && status >= 400 && status < 500 && status !== 429);
      const charged = !whole ? 0 : unbilled ? parse : final || (ok(status) && ended) ? seen : status === undefined || ok(status) ? Math.max(await whole(), reservation, seen) : 0;
      leave(run);
      // After its own answer is out, so a strike that ends the token doesn't cut that off.
      if (malformed && ++run.strikes >= STRIKES) {
        finish(run, "struck");
        shut(run);
      }
      run.reserved -= reservation;
      run.used += charged;
      if (usage) run.cacheRead = Math.max(run.cacheRead, count(usage.cache_read_input_tokens));
      if (run.used >= run.budget) spend(run);
      for (const wake of run.settling.splice(0)) wake();
      if (!whole) log(run, status ?? "gone");
      else say(`Run ${run.runId}: proxy ${path} ${status ?? "gone"} reserved=${reservation} used=${charged} total=${run.used} ${Date.now() - started}ms${answered.requestId ? ` req=${answered.requestId}` : ""}`);
    }
  };

  // Node needs no handler for a request or answer that's reset: the body's loop and pipeline() see its error.
  // A connection costs nothing to open, so they're capped and given little time to say what they want; the backlog
  // keeps a burst of connects from one run from turning others' away. No requestTimeout: a request waiting its turn
  // behind long answers hasn't had its body read, which that timeout would count against it.
  const server = createServer({ headersTimeout: HEADERS_MS, requestTimeout: 0, connectionsCheckingInterval: 1_000 }, (req, res) => void handle(req, res).catch(() => refuse(res, 500, "api_error", "The key proxy failed.")));
  server.maxConnections = CONNECTIONS;
  // headersTimeout counts only once headers start: a connection that never sends a byte is dropped as well.
  server.on("connection", (socket) => socket.setTimeout(HEADERS_MS, () => socket.destroy()));
  server.on("request", (req: IncomingMessage) => req.socket.setTimeout(0));
  server.on("clientError", (_error, socket) => {
    if (socket.writable) socket.end("HTTP/1.1 400 Bad Request\r\nconnection: close\r\n\r\n");
    else socket.destroy();
  });
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen({ port: 0, host: "127.0.0.1", backlog: 4096 }, resolve));
  const port = (server.address() as { port: number }).port;
  allowed = new Set(hosts(port).map((h) => h.toLowerCase()));

  return {
    port,
    issue(runId, budget, onEnd) {
      const token = randomBytes(32).toString("base64url");
      const key = hash(token);
      runs.set(key, { runId, budget, used: 0, reserved: 0, cacheRead: 0, inFlight: 0, queue: [], settling: [], open: new Set(), revoked: false, key, paced: 0, strikes: 0, spent: false, done: false, onEnd });
      return token;
    },
    revoke(token) {
      const run = runs.get(hash(token));
      if (run) shut(run);
    },
    used: (token) => runs.get(hash(token))?.used ?? 0,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
