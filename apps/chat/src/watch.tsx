// A conversation of an agent on one of the person's computers (agents.ts): what it said and did as trajectory-ui
// draws it (transcript.tsx), the person's words in Chat's own bubble, and a box to write to it, with Stop while it works. A
// new one starts from Chat's own box (main.tsx Composer), in the same menu. The box sends the person's words and nothing else:
// none of what Chat's own box adds (the app in front, a selection, links to files and other conversations).
// What an agent read may be a stranger's words: nothing in it is loaded, and a link is followed only by a press (agents.ts).
// A piece shows as it arrives, whole: nothing here makes words come one by one.
import { BrowserIcon, ComputerIcon, ComputerTerminal01Icon } from "@hugeicons/core-free-icons";
import { Boundary } from "alto-ui/boundary";
import { type AnyIcon, Composer, Notice, ShimmerText, Skeleton, SkeletonReveal } from "alto-ui/kit";
import { AntigravityLogo, ClaudeCodeLogo, ClaudeLogo, CodexLogo, OpenaiLogo } from "alto-ui/kit/logos";
import { fromTable } from "alto-ui/from-table";
import { useBoxOf, type Sending, type Unsent } from "./mine";
import { useDictation } from "./dictation";
import type { MayRestart } from "alto-ui/dictate";
import type { Favorite } from "../shared/chat";
import { useFoot } from "alto-ui/use-foot";
import { flushSync } from "react-dom";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { agents, askRefusedAgain, failed, threadWait, useAgents, useEnded, useRefused, useThread, type Agent, type Host, type Message, type Older, type Model, type Thread, type Watched as Now, type Refusal } from "./agents";
import { Picker, type Picked, type Place, type Provider } from "./pick";

const size = (bytes: number) => (bytes < 1000 ? `${bytes} B` : bytes < 1_000_000 ? `${Math.round(bytes / 1000)} kB` : `${(bytes / 1_000_000).toFixed(1)} MB`);

/** What draws an agent's messages (transcript.tsx): asked for as the first of its conversations is opened. */
type Drawing = typeof import("./transcript");
let drawing: Drawing | undefined;
function useDrawing(): { drawing?: Drawing; failed: boolean } {
  const [now, setNow] = useState({ drawing, failed: false });
  useEffect(() => {
    if (now.drawing) return;
    let gone = false;
    import("./transcript").then(
      (loaded) => ((drawing = loaded), gone || setNow({ drawing, failed: false })),
      () => gone || setNow({ drawing: undefined, failed: true }),
    );
    return () => void (gone = true);
  }, [now.drawing]);
  return now;
}

/** That more of a message is on the host than it sent. */
const More = ({ message: { more } }: { message: Message }) => !!more && <Notice title="Too long to show whole">{more === 1 ? "One more part of it is on the host." : `${more} more parts of it are on the host.`}</Notice>;

/** The person's own words, as they typed them. */
const Typed = ({ part }: { part: Extract<Message["children"][number], { type: "root" }> }) => (
  <>
    <p>{part.children.map((node) => (node.type === "text" ? node.value : "")).join("")}</p>
    {part.data.bytes !== undefined && <Notice title="Too long to show whole">{`This is the beginning of ${size(part.data.bytes)}. The rest is on the host.`}</Notice>}
  </>
);

/** A message that can't be drawn, of a wrong shape say, costs its own place alone. */
const Said = (said: { message: Message; drawing: Drawing; again?: boolean }) => (
  <Boundary of={said.message} instead={<li className="chat-answer"><Notice title="This message can't be shown" /></li>}>
    <Row {...said} />
  </Boundary>
);
/** Whether the person said it: what a channel brought is theirs only where the host checked that they signed it, whatever name it gives. */
const isTheirs = ({ role, from }: Message) => role === "user" && (!from || from.signed === true);
/** What follows, a message or its answer, for a screen reader: on screen its side of the column says it. Not "you": a viewer reads it too. */
export const Who = ({ said }: { said: "Message" | "Answer" }) => <span className="sr-only chat-who">{said}: </span>;
function Row({ message, drawing: { Drawn }, again }: { message: Message; drawing: Drawing; /** More of the answer above. */ again?: boolean }) {
  if (isTheirs(message)) return <li className="chat-asked"><Who said="Message" />{message.children.map((part, i) => (part.type === "root" ? <Typed key={i} part={part} /> : part.type === "media" && <small key={i}>{part.mediaType.startsWith("image/") ? "A picture" : "A file"}</small>))}<More message={message} /></li>;
  const last = message.children.at(-1);
  // Words that grow and a call that runs show by themselves that it works.
  const shows = last?.type === "root" ? last.data.part === "text" : last?.type === "call" && last.status === "running";
  return (
    <li className="chat-answer">
      {message.role === "user" && <small>{`From ${[message.from?.name, message.from?.channel].filter(Boolean).join(", over ") || "somebody else"}`}</small>}
      {/* Not before a note of the harness's own. After one it is said again: the agent goes on. */}
      {message.role === "assistant" && !again && <Who said="Answer" />}
      {message.children.length > 0 && <Drawn message={message} />}
      {message.status === "streaming" && !shows && <span role="status"><ShimmerText>Thinking</ShimmerText></span>}
      <More message={message} />
      {message.status === "interrupted" && <Notice title="Stopped">Commands the agent started in the background go on.</Notice>}
      {message.status === "failed" && !message.children.some((part) => part.type === "error") && <Notice tone="problem" title="This answer failed" />}
    </li>
  );
}

const Wait = () => (
  <div className="chat-messages">
    <div className="chat-asked"><Skeleton width="46%" height={40} radius={16} /></div>
    <div className="chat-answer">{[92, 84, 52].map((width) => <Skeleton key={width} width={`${width}%`} />)}</div>
  </div>
);

/** That nobody answers on `host`, though it is online: Chat goes on trying, and the person can ask at once. */
export const Silent = ({ host }: { host: Host }) => <Notice tone="warning" title={`${host.name} can't be read right now`} action={{ label: "Try again", run: askRefusedAgain }}>It is online, but doesn't answer Chat.</Notice>;

/** A conversation on `host`, from its end, which stays in view as it grows until the person scrolls away. */
export const Watch = ({ host, thread, onProblem, mayRestart, answering, ...rest }: { host: Host; thread: string } & Elsewhere & Asking) => (
  <Watched host={host} now={useThread(host.id, thread)} box={useBox({ host, thread, onProblem, mayRestart, answering })} onProblem={onProblem} {...rest} />
);

/** The computers a new conversation can start on, and what starts one there (none: in this browser), with the words that stand in this one's box. */
type Elsewhere = { hosts?: Host[]; onElsewhere?: (to: NewPlace) => void } & Stars;
/** A new conversation somewhere else: on `host`, or in this browser without one. `words`: what stands in the box the person is at, to take along. `pick`: what was pressed of the new place, where it was a starred model. Each by its name, so none is taken for another. */
export type NewPlace = { host?: string; words?: string; pick?: Picked };
/** The models the person starred, what stars one or takes its star off, and what a place has, where known: a starred one that isn't among it can't be picked. */
export type Stars = { favorites?: Favorite[]; onFavor?: (what: Favorite, on: boolean) => void; offers?: (place: string) => Provider[] | undefined };
/** The mark of a starred model's provider: the assistant's in this browser, an agent's on a computer. */
export const starIcon = (f: Favorite): AnyIcon => (f.place === BROWSER.id ? (f.provider === "openai" ? OpenaiLogo : ClaudeLogo) : markOf(f.provider));

/** Says what went wrong, in words for the person. */
type Told = (problem: string) => void;
/** `mayRestart`, `answering`: the kit's dictate's, for the start of the page its first yes to the microphone takes. */
type Asking = { onProblem: Told; mayRestart: MayRestart; answering: () => boolean };

/** An agent's mark: its own where the kit has it. */
const MARKS: Record<string, AnyIcon> = { "claude-code": ClaudeCodeLogo, codex: CodexLogo, "antigravity-cli": AntigravityLogo };
const markOf = (harness: string) => fromTable(MARKS, harness) ?? ComputerTerminal01Icon;

/** This browser among the places, first: `browser` is its id. */
export const BROWSER: Place = { id: "browser", name: "This browser", icon: BrowserIcon };
/** Why a computer refused, by Alto's code for it, in the two or three words its row has room for; Alto's own sentence is said where it is picked. One without words of its own here "can't be used". */
const REFUSED: Record<string, string> = { "needs-update": "Needs an update", "unknown-query": "Needs an update", "not-paired": "Not set up here", "not-allowed": "Not allowed there" };
/** `refused`: the computers known to refuse, with why (agents.ts useRefused). */
export const placesOf = (hosts: Host[], refused: Record<string, Refusal> = {}): Place[] => [BROWSER, ...hosts.map((h) => ({ id: h.id, name: h.name, icon: ComputerIcon, ...(!h.online ? { off: "Offline" } : refused[h.id] && { refuses: REFUSED[refused[h.id]!.code] ?? "Can't be used" }) }))];
const LEVELS: Record<string, string> = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };
/** A model's levels by name. Where the agent names none it takes by itself, "Default" comes first, which asks for none. */
const levelsOf = (m: Model) => (m.efforts.length ? [...(m.effort ? [] : [{ id: "", name: "Default", default: true as const }]), ...m.efforts.map((id) => ({ id, name: fromTable(LEVELS, id) ?? id, ...(id === m.effort && { default: true as const }) }))] : undefined);
/** Why no agent can start on one, after its name. */
const WHY: Record<NonNullable<Agent["why"]>, string> = { "signed-out": "signed out there", "own-sign-in": "it has only your own sign-in there, which Alto's agents don't get", "not-running": "its server isn't running there", "not-yet": "it can't be started from Alto yet", "no-answer": "it didn't say what it offers there" };
/** A computer's agents as the menu's providers: one that can't start there says why, and comes last. */
export const providersOf = (all: Agent[], host: Host): Provider[] =>
  all
    .map((a) => ({ id: a.harness, name: a.name, icon: markOf(a.harness), models: (a.models ?? []).map((m) => ({ id: m.id, name: m.provider ? `${m.name}, ${m.provider}` : m.name, default: m.default, efforts: levelsOf(m) })), problem: a.why ? WHY[a.why].replace("there", `on ${host.name}`) : a.signedIn ? undefined : WHY["signed-out"].replace("there", `on ${host.name}`) }))
    .sort((a, b) => Number(!!a.problem) - Number(!!b.problem));
/** How agents run today, said at the menu's foot. */
export const MODES = { "acts on its own": "Full access", "asks first": "Asks first" };

/** The box under an agent's conversation (mine.ts), one while it ends and goes on again, with dictation into it. */
function useBox({ host, thread, ...asking }: { host: Host; thread: string } & Asking) {
  const box = useBoxOf(host.id, thread);
  const ref = useRef<HTMLFormElement>(null);
  const { drop, ...dictation } = useDictation({ into: () => ref.current!.querySelector("textarea")!, write: box.write, at: () => ({ watched: { host: host.id, thread } }), ...asking });
  /** Sends `text` to the agent, whatever is in the box. What fails stays in the conversation. */
  const send = (text: string) => {
    const { message, had, failed: stays } = box.sends(text);
    agents.send(host.id, thread, message).then(had, (e: unknown) => {
      const why = stays() && failed(e, host);
      if (why) asking.onProblem(why);
    });
  };
  /** Back into the box, below what is there, with the caret at its end. */
  const edit = ({ id, text }: Unsent) => {
    drop();
    box.forget(id);
    flushSync(() => box.write([box.text, text].filter((one) => one.trim()).join("\n\n")));
    const field = ref.current?.querySelector("textarea");
    field?.focus();
    field?.setSelectionRange(field.value.length, field.value.length);
  };
  return { ...box, drop, send, edit, field: { ref, text: box.text, onText: box.write, ...dictation } };
}
type BoxOf = ReturnType<typeof useBox>;

/** The box under an agent's conversation: the person's words to it, and Stop while its turn runs. Where it runs and its agent stay as it started; its model and effort change where the agent can. */
function Box({ host, thread, hosts = [host], onElsewhere, favorites, onFavor, offers, box, onProblem }: { host: Host; thread: Thread; box: BoxOf; onProblem: Told } & Elsewhere) {
  const { all } = useAgents(host);
  const refused = useRefused();
  const agent = all?.find((a) => a.harness === thread.harness);
  const tell = (e: unknown) => {
    const why = failed(e, host);
    if (why) onProblem(why);
  };
  const send = () => {
    box.drop();
    box.write("");
    box.send(box.text.trim());
  };
  return (
    <Composer
      {...box.field}
      className="chat-composer"
      docked
      held={box.going}
      queues
      hints={[`Write to ${agent?.name ?? "the agent"}`]}
      onSend={send}
      onStop={thread.can.interrupt ? () => void agents.interrupt(host.id, thread.id).catch(tell) : undefined}
      tray={
        <Picker
          fixed
          still={thread.can.model}
          places={placesOf(hosts.some((h) => h.id === host.id) ? hosts : [host, ...hosts], refused)}
          // The words go along, and stand here no more.
          onElsewhere={onElsewhere && (({ place, pick }) => (onElsewhere({ host: place === BROWSER.id ? undefined : place, words: box.text, pick }), box.write("")))}
          onOpen={askRefusedAgain}
          favorites={favorites}
          onFavor={onFavor}
          offers={offers}
          iconOf={starIcon}
          providers={all && providersOf(all.filter((a) => a.harness === thread.harness), host)}
          value={{ place: host.id, provider: thread.harness, model: thread.model, effort: thread.effort }}
          mode={MODES[thread.mode]}
          onChange={({ model, effort }) => void agents.set(host.id, thread.id, { model, effort: effort || undefined }).catch(tell)}
        />
      }
    />
  );
}

/** The box under a conversation that ended: the person's next words, with which a new agent goes on in it once they said yes in Alto's own window. `ended`: when it ended, as its host's list says it. */
function GoOn({ host, thread, ended, box, onProblem }: { host: Host; thread: Thread; ended: string; box: BoxOf; onProblem: Told }) {
  const send = () => {
    const words = box.text.trim();
    if (!words || box.going) return;
    box.drop();
    box.goes(true);
    agents
      .resume(host.id, thread.id, ended, { message: { id: crypto.randomUUID(), text: words } })
      .then(
        // Its words stand in the conversation now.
        () => box.sent(words),
        (e: unknown) => {
          const why = failed(e, host);
          if (why) onProblem(why);
        },
      )
      .finally(() => box.goes(false));
  };
  return <Composer {...box.field} className="chat-composer" docked held={box.going} hints={["Write to go on in this conversation"]} onSend={send} />;
}

/** Messages that are still on the computer: they come as the person nears them, or at a press. */
function Earlier({ older, root }: { older: Older; root: React.RefObject<HTMLDivElement | null> }) {
  const row = useRef<HTMLLIElement>(null);
  /** How many there were as they were last asked for: a load that brought none isn't asked for again but by a press. */
  const asked = useRef<number>(undefined);
  useEffect(() => {
    if (older.loading || asked.current === older.count) return;
    const seen = new IntersectionObserver(([e]) => {
      if (!e!.isIntersecting || asked.current === older.count) return;
      asked.current = older.count;
      older.load();
    }, { root: root.current, rootMargin: "600px 0px" });
    seen.observe(row.current!);
    return () => seen.disconnect();
  }, [older.loading, older.count, older.before]);
  return (
    <li ref={row} className="chat-earlier" role="status">
      {older.loading ? <ShimmerText>Loading earlier messages</ShimmerText> : <button type="button" onClick={() => older.load()}>{older.count === 1 ? "1 earlier message" : `${older.count.toLocaleString("en-US")} earlier messages`}</button>}
    </li>
  );
}

/** How long a message its host has may stand before the host tells of it itself: some never do, under this id. */
const TOLD_MS = 15_000;
/** Under a message that is still on its way after a moment. */
function Late() {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(setLate, 2_000, true);
    return () => clearTimeout(timer);
  }, []);
  return late && <small role="status">Sending</small>;
}

/** The same, from the query's answer as it is `now`. */
export function Watched({ host, now, box: words, onProblem, ...elsewhere }: { host: Host; now: Now; box: BoxOf; onProblem: Told } & Elsewhere) {
  const { data, status } = now;
  const box = useRef<HTMLDivElement>(null);
  const { drawing, failed: undrawn } = useDrawing();
  const foot = useFoot(box, 60, { holds: true });
  const there = !!data && !!drawing;
  // An ended one goes on from the moment its host's list says it ended, on a host that can.
  const ended = useEnded(host.id, host.resumes && data?.status === "ended" ? data.id : undefined);
  useLayoutEffect(() => {
    if (there) foot.toFoot();
  }, [there]);
  /** What was sent and isn't told of by the host yet: each stands once, and keeps its place as the host's own takes over. */
  const told = data && new Set([...data.messages, ...data.queued].map(({ id }) => id));
  const isLeft = ({ id }: { id: string }) => !told!.has(id);
  const sending = told ? words.sending.filter(isLeft) : [];
  /** What couldn't be sent. One that failed may have come all the same: the host's own stands for it then. */
  const unsent = told ? (JSON.parse(words.unsent) as Unsent[]).filter(isLeft) : [];
  useEffect(() => {
    if (!told) return;
    for (const { id } of JSON.parse(words.unsent) as Unsent[]) if (told.has(id)) words.forget(id);
    const over = words.sending.filter(({ id, at }) => told.has(id) || (status === "live" && at !== undefined && Date.now() - at >= TOLD_MS));
    if (over.length) return void words.landed(over.map(({ id }) => id));
    const next = Math.min(...sending.map(({ at }) => at ?? Infinity));
    if (status !== "live" || next === Infinity) return;
    const timer = setTimeout(() => words.landed(sending.filter(({ at }) => at === next).map(({ id }) => id)), next + TOLD_MS - Date.now());
    return () => clearTimeout(timer);
  }, [data?.messages, data?.queued, words.sending, words.unsent, status]);
  // What the person sends takes them back to the newest words: only what is new at the end, not an earlier message that came in.
  const known = useRef<ReadonlySet<string>>(undefined);
  useLayoutEffect(() => {
    if (!data) return;
    const all = [...data.messages.map((m) => ({ id: m.id, own: isTheirs(m) })), ...[...data.queued, ...sending].map((w) => ({ id: w.id, own: true }))];
    const had = known.current;
    known.current = new Set(all.map((m) => m.id));
    if (had && all.slice(all.findLastIndex((m) => had.has(m.id)) + 1).some((m) => m.own)) foot.toFoot();
  }, [data?.messages, data?.queued, words.sending]);
  // What is at the top of the view stays there as earlier messages come in above it, wherever in the list they were missing.
  // A row's place is measured in the list: what offsetTop counts from changes as the loading animation ends.
  const places = useRef<{ el: HTMLElement; at: number }[]>([]);
  const measure = (list: HTMLElement) => void (places.current = [...list.querySelectorAll<HTMLElement>(":scope > li:not(.chat-earlier)")].map((el) => ({ el, at: el.offsetTop - list.offsetTop })));
  // Unfolding something in a row draws that row alone: the places are taken again, so the next draw corrects only for what it adds.
  const sized = useCallback((list: HTMLOListElement) => {
    const seen = new ResizeObserver(() => measure(list));
    seen.observe(list);
    return () => seen.disconnect();
  }, []);
  useLayoutEffect(() => {
    const list = box.current?.querySelector<HTMLElement>("ol.chat-messages");
    if (!box.current || !list) return void (places.current = []);
    /** How far into the list the view begins, with the rows as they were before this draw. */
    const into = box.current.getBoundingClientRect().top - list.getBoundingClientRect().top;
    const here = places.current.filter(({ el }) => el.parentElement === list);
    const held = here.findLast(({ at }) => at <= into) ?? here[0];
    if (held) box.current.scrollTop += held.el.offsetTop - list.offsetTop - held.at;
    measure(list);
  });
  // Every hook is above: what follows leaves early, and may not be so on the next draw.
  if (status === "ended") return <div className="chat-scroll"><div className="chat-messages">{now.reason === "no-conversation" ? <Notice title="This conversation isn't there any more">{`${host.name} no longer has it.`}</Notice> : <Notice title={`Chat can't read the agents on ${host.name}`}>{now.message}</Notice>}</div></div>;
  if (!host.online && !data) return <div className="chat-scroll"><div className="chat-messages"><Notice tone="warning" title={`${host.name} is offline`}>Open Alto on that host to read its agents' conversations here.</Notice></div></div>;
  if (status === "loading" && now.silent) return <div className="chat-scroll"><div className="chat-messages"><Silent host={host} /></div></div>;
  if (data && data.messages.length > 0 && !data.tree) return <div className="chat-scroll"><div className="chat-messages"><Notice title={`Update Alto's program on ${host.name}`}>It is too old to show its agents' conversations here.</Notice></div></div>;
  const wait = data && threadWait(host, data);
  if (undrawn) return <div className="chat-scroll"><div className="chat-messages"><Notice tone="problem" title="This conversation couldn't be shown">Reload the page to try again.</Notice></div></div>;
  return (
    <>
    <div className="chat-scroll" ref={box} {...foot.handlers}>
      <SkeletonReveal loading={!there} skeleton={<Wait />}>
        {data && drawing && (
          <drawing.Transcript messages={data.messages} scroller={box.current}>
          <ol ref={sized} className="chat-messages" aria-label={data.title}>
            {data.incomplete && !data.older && <li><Notice title="This isn't the beginning">{`What was said before is only on ${host.name}.`}</Notice></li>}
            {data.messages.flatMap((m, i) => [...(data.older ?? []).filter((o) => o.before === m.id).map((o) => <Earlier key={`before ${m.id}`} older={o} root={box} />), <Said key={m.id} message={m} drawing={drawing} again={data.messages[i - 1]?.role === "assistant" && !data.older?.some((o) => o.before === m.id)} />])}
            {[...data.queued, ...sending].map((w: Sending) => <li key={w.id} className="chat-asked"><Who said="Message" /><p>{w.text}</p>{!told!.has(w.id) ? w.at === undefined && <Late /> : data.status === "running" && <small>The agent reads it after this turn</small>}</li>)}
            {unsent.map((w) => (
              <li key={w.id} className="chat-asked">
                <Who said="Message" />
                <p>{w.text}</p>
                <small className="chat-unsent">
                  Not sent
                  {status === "live" && data.can.send && <button type="button" onClick={() => (words.forget(w.id), words.send(w.text))}>Send again</button>}
                  {status === "live" && (data.can.send || ended) && <button type="button" onClick={() => words.edit(w)}>Edit</button>}
                </small>
              </li>
            ))}
            {wait && <li><Notice title={wait} /></li>}
            {data.interrupting && !wait && <li role="status"><ShimmerText>Stopping</ShimmerText></li>}
            {data.status === "ended" && <li><Notice title="This conversation has ended">{ended && status === "live" ? `Its agent on ${host.name} runs no more. Write below to have a new one go on here: it will remember everything it read in this conversation.` : `Its agent on ${host.name} runs no more, so nothing can be sent to it. Start a new conversation to go on.`}</Notice></li>}
            {status === "offline" && <li><Notice tone="warning" title={`Not connected to ${host.name}`}>This is what Chat read last. The rest comes by itself once the connection is back.</Notice></li>}
          </ol>
          </drawing.Transcript>
        )}
      </SkeletonReveal>
    </div>
    {data && status === "live" && data.can.send && <Box host={host} thread={data} box={words} onProblem={onProblem} {...elsewhere} />}
    {data && status === "live" && data.status === "ended" && ended && <GoOn host={host} thread={data} ended={ended} box={words} onProblem={onProblem} />}
    </>
  );
}
