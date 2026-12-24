// Brain Dump's page, kept to one thing: a box that takes what you say or type, a Format button with four shapes to
// pick from, and the result beside it (one at a time: a new one replaces the last). The dump and its formatted versions are the file's Statewire host's (backend/src/host.ts), live for
// everyone on the file. Speech comes as text from Alto (alto.voice), and the formatting from Alto's AI (format.ts).
// Drawn with alto-ui, as the other apps are. A prototype.
import "./styles.css";
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { AppName } from "alto-ui/app-name";
import { Button, cn, confirm } from "alto-ui";
import { radioKeys } from "alto-ui/keys";
import { Offline, useCanWrite, Waiting } from "alto-ui/live";
import { sameItems, useKept } from "alto-ui/shared-kept";
import { Copy, Mic, Square, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { StatewireSendError, useStatewire } from "statewire";
import type { Commands, Kind, Output, State } from "../backend/src/host";
import { format } from "./format";
import { evaluationOf, type NoteType, optionParts, untagged } from "./prompt";

/**
 * A command that failed because the page's stream to the file stopped: statewire held it through a refusal for a
 * moment (cloudTransport's refusalGraceMs), so the file stayed out of reach past that. The next command attaches again.
 */
const streamGone = (e: unknown) =>
  e instanceof StatewireSendError && (e.failure.fate === "aborted" || e.failure.fate === "lost") && e.failure.cause === "stream-gone";

const errorText = (e: unknown) =>
  streamGone(e)
    ? "Couldn't reach this file, so that wasn't saved. Try again."
    : e instanceof CloudError || e instanceof Error
      ? e.message
      : String(e);

/** How long after the last change the dump is saved. */
const SAVE_AFTER_MS = 500;

const SHAPES: { kind: Kind; name: string }[] = [
  { kind: "stickies", name: "Stickies" },
  { kind: "bullets", name: "Bullets" },
  { kind: "writeup", name: "Write-up" },
  { kind: "evaluate", name: "Evaluate" },
];

/** The browser's own speech recognition, for local development outside Alto (Chrome has it). */
type Recognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  onresult: ((e: any) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: any) => void) | null;
};
const BrowserRecognition: (new () => Recognition) | undefined = import.meta.env
  .DEV
  ? ((window as any).SpeechRecognition ??
    (window as any).webkitSpeechRecognition)
  : undefined;

/** What each sticky colour means, in the order the notes are read and the key under them lists them. */
const NOTE_NAMES: [NoteType, string][] = [
  ["topic", "Topic"],
  ["want", "Want"],
  ["idea", "Idea"],
  ["concern", "Concern"],
  ["question", "Question"],
  ["todo", "To do"],
];

/** Only where the app runs from this machine (Alto's local sandbox, or the standalone page): the Demo button. */
const LOCAL =
  location.hostname === "localhost" || location.hostname.endsWith(".localhost");

/** The dumps Demo offers: one about the app itself, and a real one that weighs a decision (good for Evaluate). */
const DEMOS: { name: string; text: string }[] = [
  {
    name: "What Brain Dump is",
    text: "okay so brain dump is this little app I'm making for Alto, um, the idea is you just talk or type whatever is in your head and you don't have to organize it at all. there's one box and a mic button so it listens to you. then you pick a shape, like stickies or bullets or a write-up, and you hit format and it turns your mess into that. I really want it to stay super minimal, like one input and that's it, no extra stuff on the page. the stickies are my favorite part, and you can color them by type if you want, like green is stuff I want and red is stuff that worries me. the bullets are for when you just need the point fast, and the write-up is more formal, something you could send to somebody. and then evaluate is the one where it actually thinks with me, like it tells me which of my ideas hold up and pushes back on the ones that don't. I also want a clear button so you can start over. one problem is it needs your own AI key in Alto settings to work, which might confuse people. and I'm not sure four shapes is the right number, maybe that's too many? I need to ask Simon how apps get released. oh and can other people see my dump, like if I share the file, does it update live for them?",
  },
  {
    name: "Naming Alto",
    text: "Okay here's my thoughts about Alto naming. um the company name is Agentbase AI and I like the idea of family branding, like kind of how maybe Apple does it or Google does it where they have an identifiable name in their products. I like the idea of base specifically because Alto is like a home base for all your apps. um where I'm not sure is about naming it something like a base or base or along the lines of just base, because assistant-ui isn't following that family branding and it's the most popular product. but then I was thinking another direction could be that it's the apps that get the family branding, like the app names, and not every product has to follow the same family, or it could be like base assistant. like some actual names I've thought of are just Base, or AppBase, or Base OS, or maybe Homebase or Basestation, and then on the assistant side Assistant Base or Assistant OS. I don't know, this is why this is a brain dump and this is why I needed to make a brain dump app lol. and then I was also just wondering is Alto more so a consumer product or a developer product, and depending on the answer I think that could also change how we family name and brand the products.",
  },
];

/** An output as plain text, for the clipboard. */
function asText(o: Output): string {
  if (o.kind === "evaluate") {
    const e = evaluationOf(o.items);
    return [
      o.title,
      e.summary,
      ...e.thoughts.map(
        (t) => `- ${t.thought}${t.take ? `\n  Take: ${t.take}` : ""}`,
      ),
      e.options.length
        ? `Worth considering:\n${e.options.map(optionParts).map(({ name, note }) => `- ${name}${note ? `: ${note}` : ""}`).join("\n")}`
        : "",
      e.questions.length
        ? `Open questions:\n${e.questions.map((q) => `- ${q.question}${q.guess ? ` (best guess: ${q.guess})` : ""}`).join("\n")}`
        : "",
    ]
      .filter(Boolean)
      .join("\n\n");
  }
  if (o.kind === "writeup")
    return [o.title, ...o.items].filter(Boolean).join("\n\n");
  return o.items
    .map((i) => `- ${o.kind === "stickies" ? untagged(i).text : i}`)
    .join("\n");
}

const COLOURS_KEY = "braindump-colours";

/**
 * The notes, most important first, all on yellow paper. Colours is the person's choice (kept in this browser): each
 * note then takes its type's colour, the notes are grouped by type, and a key names the colours.
 */
function Stickies({ items }: { items: string[] }) {
  const [colours, setColours] = useState(
    () => localStorage.getItem(COLOURS_KEY) === "on",
  );
  const order = NOTE_NAMES.map(([type]) => type);
  const all = items.map(untagged);
  const notes = colours
    ? [...all].sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type))
    : all;
  const used = NOTE_NAMES.filter(([type]) => all.some((n) => n.type === type));
  return (
    <>
      <ul className="stickies">
        {notes.map((n, i) => (
          <li key={i} data-type={colours ? n.type : undefined}>
            {n.text}
          </li>
        ))}
      </ul>
      {used.length > 1 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-4">
          <button
            type="button"
            className="sticky-colours"
            aria-pressed={colours}
            onClick={() => {
              localStorage.setItem(COLOURS_KEY, colours ? "off" : "on");
              setColours(!colours);
            }}
          >
            Colour by type
          </button>
          {colours && (
            <ul aria-label="What the colours mean" className="sticky-key">
              {used.map(([type, name]) => (
                <li key={type} data-type={type}>
                  {name}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}

/** The arrow from a thought to the take on it. */
const Leads = () => (
  <svg
    className="eval-leads"
    viewBox="0 0 24 12"
    width="24"
    height="12"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    <path d="M1 6h21M17.5 1.5 22 6l-4.5 4.5" />
  </svg>
);

/**
 * Evaluate, drawn as a map read top to bottom along one line: what the dump is about, then each thought branching off
 * with an arrow to the honest take on it, then the candidates to weigh, then what is still open.
 */
function Evaluation({ title, items }: { title: string; items: string[] }) {
  const e = evaluationOf(items);
  return (
    <div className="eval-map">
      <div className="eval-root">
        {title && <h2>{title}</h2>}
        {e.summary && <p>{e.summary}</p>}
      </div>
      <h3 className="eval-stage">Your thinking</h3>
      {e.thoughts.map((t, i) => (
        <div key={i} className="eval-branch eval-pair">
          <p className="eval-thought">{t.thought}</p>
          {t.take && (
            <>
              <Leads />
              <p className="eval-take">{t.take}</p>
            </>
          )}
        </div>
      ))}
      {e.options.length > 0 && (
        <>
          <h3 className="eval-stage">Worth considering</h3>
          <ul className="eval-branch eval-options">
            {e.options.map((o, i) => {
              const { name, note } = optionParts(o);
              return (
                <li key={i}>
                  <strong>{name}</strong>
                  {note && <span>{note}</span>}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {e.questions.length > 0 && (
        <>
          <h3 className="eval-stage">Still open</h3>
          {e.questions.map((q, i) => (
            <div key={i} className="eval-branch eval-question">
              <p>{q.question}</p>
              {q.guess && <p className="eval-guess">Best guess: {q.guess}</p>}
            </div>
          ))}
        </>
      )}
    </div>
  );
}

function Result({ output }: { output: Output }) {
  const [copied, setCopied] = useState(false);
  return (
    <article className="result">
      {output.kind === "bullets" && output.title && (
        <h2 className="writeup-title mb-6">{output.title}</h2>
      )}
      {output.kind === "stickies" && <Stickies items={output.items} />}
      {output.kind === "bullets" && (
        <div className="prose">
          <ul>
            {output.items.map((b, i) => (
              <li key={i}>{b}</li>
            ))}
          </ul>
        </div>
      )}
      {output.kind === "evaluate" && (
        <Evaluation title={output.title} items={output.items} />
      )}
      {output.kind === "writeup" && (
        <div className="prose">
          {output.title && <h2 className="writeup-title">{output.title}</h2>}
          {output.items.map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
      )}
      <Button
        variant="ghost"
        size="sm"
        className="mt-4 -ml-2 text-muted-foreground"
        onClick={() =>
          void navigator.clipboard.writeText(asText(output)).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          })
        }
      >
        <Copy />
        {copied ? "Copied" : "Copy"}
      </Button>
    </article>
  );
}

/** What the page works on: the dump with its results, and the three things done to it. */
type Source = {
  state: State | undefined;
  commands: {
    [K in keyof Commands]: (
      ...args: Parameters<Commands[K]>
    ) => Promise<unknown>;
  };
};

/** The file's own dump, live for everyone on it. `moveIn`: dumps this browser kept (moveKept), to move into it. */
function LiveDump({ worker, moveIn = [] }: { worker: LiveWorker; moveIn?: string[] }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, commands, connection } = useStatewire<State | undefined, Commands>({ transport });
  const canEdit = useCanWrite(worker);
  const moving = useRef(false);
  // Dumps that didn't fit in the file: they stay in this browser, and the person can copy them out.
  const [left, setLeft] = useState<string[]>([]);
  useEffect(() => {
    if (!state || moving.current || !moveIn.length) return;
    moving.current = true;
    void moveKept(moveIn, state, commands).then(setLeft, (e: unknown) =>
      console.error("[braindump] couldn't move this browser's dump into the file; it stays here, and moves on the next open:", e),
    );
  }, [state, commands, moveIn]);
  if (!state) return <Waiting connection={connection} worker={worker} loading="Loading the dump…" failed="The dump didn't load." />;
  return (
    <>
      <Offline connection={connection} unsaved={canEdit} className="mx-auto mt-3 max-w-2xl px-gutter" />
      {left.map((text, i) => (
        <LeftOver key={i} text={text} />
      ))}
      <Dump state={state} commands={commands} canEdit={canEdit} />
    </>
  );
}

/** A dump this browser kept that is too long to go into the file: it stays here, and Copy takes it out. */
function LeftOver({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div role="status" className="mx-auto mt-3 flex max-w-2xl items-center gap-3 rounded-md border px-3 py-2 text-meta">
      <span className="min-w-0 flex-1">
        A dump saved in this browser is too long to add to this file. Copy it now: the browser may clear it.
      </span>
      <Button
        variant="outline"
        size="sm"
        onClick={() =>
          void navigator.clipboard.writeText(text).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          })
        }
      >
        <Copy />
        {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}

/** The longest dump a file takes (the host's MAX_CHARS). */
const MAX_CHARS = 100_000;

/**
 * Moves the dumps this browser kept (a file on this device before it moved to the person's host, or the dump made
 * signed out with no file) into the file: its text after the file's own (or as it, when the file has none), and its
 * outputs. Each leaves this browser once it is in the file; one that won't fit stays. Run again after a move cut
 * short, it adds only what the file lacks.
 */
async function moveKept(keys: string[], state: State, commands: Source["commands"]): Promise<string[]> {
  const left: string[] = [];
  let text = state.text;
  const has = new Set(state.outputs.map((o) => JSON.stringify([o.kind, o.title, o.items])));
  for (const key of keys) {
    const dump = kept(key);
    if (!dump) continue;
    const joined = !dump.text.trim() || text.includes(dump.text) ? text : text.trim() ? `${text.trimEnd()}\n\n${dump.text}` : dump.text;
    if (joined.length > MAX_CHARS) {
      left.push(dump.text);
      continue;
    }
    if (joined !== text) await commands.write(joined);
    text = joined;
    // Oldest first, so the newest ends up on top as it was. One the file has already (a move cut short, run again)
    // isn't added twice.
    for (const o of [...dump.outputs].reverse()) {
      const same = JSON.stringify([o.kind, o.title, o.items]);
      if (has.has(same)) continue;
      await commands.add(o.kind, o.title, o.items);
      has.add(same);
    }
    localStorage.removeItem(key);
  }
  return left;
}

/** Where a file on this device keeps its dump: all of the app's files share this browser's storage, so each has its own key. */
const LOCAL_KEY = "braindump";
const localKey = (file?: string) => (file ? `${LOCAL_KEY}:${file}` : LOCAL_KEY);

/** The dump in a kept text, with the results that are as they were in `was` the same ones; undefined when it holds none. */
function dumpIn(text: string, was?: State): State | undefined {
  try {
    const state = JSON.parse(text) as State;
    if (typeof state.text === "string" && Array.isArray(state.outputs))
      return { ...state, outputs: sameItems(state.outputs, was?.outputs) };
  } catch {
    // Nothing kept there.
  }
  return undefined;
}
const kept = (key: string) => dumpIn(localStorage.getItem(key) ?? "");

/**
 * A dump kept in this browser only, under `storage`: a file on this device, which has no LiveWorker behind it (signed
 * out of Alto Cloud). Speaking and formatting work the same; nothing is shared and agents can't reach it. Every window
 * that has it open shares it (alto-ui/shared-kept).
 */
function LocalDump({ storage }: { storage: string }) {
  const [state, put] = useKept<State>(storage, dumpIn, () => ({ text: "", outputs: [] }));
  const [commands] = useState<Source["commands"]>(() => {
    const change = (next: (s: State) => State) => {
      if (!put(next)) throw new Error("This browser has no room left for it: it stays only while this page is open. Sign in to keep it.");
    };
    return {
      write: async (text) => change((s) => ({ ...s, text })),
      add: async (kind, title, items) => {
        // Made once: a change may be laid again over what another window wrote. Two windows can make one in the same
        // millisecond.
        const made = { id: Date.now() + Math.random(), kind, title, items, at: Date.now() };
        change((s) => (s.outputs.some((o) => o.id === made.id) ? s : { ...s, outputs: [made, ...s.outputs] }));
      },
      remove: async (id) =>
        change((s) => ({
          ...s,
          outputs: s.outputs.filter((o) => o.id !== id),
        })),
    };
  });
  return <Dump state={state} commands={commands} />;
}

/** `canEdit`: false for a viewer, who reads the dump and its result and changes nothing. */
function Dump({ state, commands, canEdit = true }: Source & { canEdit?: boolean }) {
  const [text, setText] = useState("");
  /** The text last loaded or saved: a state that equals it is our own echo. */
  const shown = useRef<string | null>(null);
  const dirty = useRef(false);
  const latest = useRef("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stopVoice = useRef<(() => void) | null>(null);
  const [kind, setKind] = useState<Kind>("stickies");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [note, setNote] = useState<string>();
  const [listening, setListening] = useState(false);
  const [partial, setPartial] = useState("");
  const [level, setLevel] = useState(0);
  /** The last result Format made and couldn't keep: Format again with the same text and shape keeps it, no new AI call. */
  const unkept = useRef<{ kind: Kind; text: string; made: Awaited<ReturnType<typeof format>> }>(undefined);

  // The file's dump, when it isn't what the box has: first load, or a save from someone else.
  useEffect(() => {
    if (!state || dirty.current || state.text === shown.current) return;
    shown.current = state.text;
    latest.current = state.text;
    setText(state.text);
  }, [state]);

  const save = useCallback(async () => {
    const saving = latest.current;
    dirty.current = false;
    shown.current = saving;
    try {
      await commands.write(saving);
      setProblem(undefined);
    } catch (e) {
      // Not in the file: the box keeps it, and the next change saves it again.
      dirty.current = true;
      setProblem(errorText(e));
    }
  }, [commands]);

  const change = useCallback(
    (next: string) => {
      latest.current = next;
      setText(next);
      dirty.current = true;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void save(), SAVE_AFTER_MS);
    },
    [save],
  );

  /** A finished phrase from the microphone, added to the end of the dump. */
  const heard = useCallback(
    (phrase: string) => {
      const said = phrase.trim();
      if (!said) return;
      const before = latest.current;
      change(
        before && !/\s$/.test(before) ? `${before} ${said}` : before + said,
      );
    },
    [change],
  );

  function listenInBrowser() {
    const rec = new BrowserRecognition!();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = navigator.language || "en-US";
    rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) heard(e.results[i][0].transcript);
        else interim += e.results[i][0].transcript;
      }
      setPartial(interim);
    };
    rec.onerror = (e) => setProblem(`The microphone stopped (${e.error}).`);
    rec.onend = () => {
      stopVoice.current = null;
      setListening(false);
      setPartial("");
    };
    stopVoice.current = () => rec.stop();
    setListening(true);
    rec.start();
  }

  function listen() {
    // A session is still starting (the shell asks for the mic and picks a recognizer first): a second one would hear
    // the same words and add each phrase twice.
    if (stopVoice.current) return;
    setProblem(undefined);
    let failed: string | undefined;
    const session = alto.voice.transcribe(
      { language: navigator.language || "en-US" },
      (e) => {
        if (e.event === "listening") setListening(true);
        else if (e.event === "level") setLevel(e.level);
        else if (e.event === "partial") setPartial(e.text);
        else if (e.event === "final") {
          setPartial("");
          heard(e.text);
        } else if (e.event === "error") failed = e.message;
        else if (e.event === "end") {
          stopVoice.current = null;
          setListening(false);
          setPartial("");
          setLevel(0);
          // Outside Alto (local development) the browser's own recognition stands in.
          if (failed && BrowserRecognition) listenInBrowser();
          else if (failed) setProblem(failed);
        }
      },
    );
    stopVoice.current = () => session.stop();
  }

  useEffect(() => () => stopVoice.current?.(), []);

  /** Local only: fills the box with one of the demo dumps and formats it. */
  const [demos, setDemos] = useState(false);
  function demo(text: string) {
    setDemos(false);
    stopVoice.current?.();
    change(text);
    void run();
  }

  async function run() {
    setBusy(true);
    setProblem(undefined);
    setNote(undefined);
    try {
      const text = latest.current.trim();
      const kept = unkept.current;
      const made = kept && kept.kind === kind && kept.text === text ? kept.made : await format(kind, text);
      unkept.current = { kind, text, made };
      const old = state?.outputs.map((o) => o.id) ?? [];
      const removeOld = async () => {
        for (const id of old.splice(0)) await commands.remove(id).catch(() => {});
      };
      await commands.add(kind, made.title, made.items).catch(async (e: unknown) => {
        // The file keeps only so many (agents add them too): the old ones go first then.
        if (!(e instanceof StatewireSendError && "code" in e.failure && e.failure.code === "full")) throw e;
        await removeOld();
        return commands.add(kind, made.title, made.items);
      });
      unkept.current = undefined;
      // One result at a time: the new one takes the old one's place.
      await removeOld();
      setNote(made.note);
    } catch (e) {
      setProblem(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  /** Start over: an empty box and no result. */
  async function clear() {
    stopVoice.current?.();
    clearTimeout(timer.current);
    latest.current = "";
    setText("");
    setPartial("");
    setNote(undefined);
    const old = state?.outputs.map((o) => o.id) ?? [];
    await save();
    for (const id of old) await commands.remove(id).catch(() => {});
  }

  const result = state?.outputs[0];

  return (
    <main className="page mx-auto px-gutter pb-16 text-body">
      <h1 className="sr-only"><AppName /></h1>
      <div className="dump-side">
        <section
          aria-label="Your dump"
          className={cn("dump-box", listening && "dump-box-live")}
        >
          <textarea
            aria-label="Dump"
            placeholder={canEdit ? "What's on your mind?" : undefined}
            value={text}
            maxLength={MAX_CHARS}
            disabled={!state}
            readOnly={!canEdit}
            onChange={(e) => change(e.target.value)}
          />
          {partial && (
            <p className="px-5 pb-2 text-[17px] leading-7 text-muted-foreground">
              {partial}
            </p>
          )}
          <footer className="dump-foot">
            {canEdit ? (
              <>
                <div className="flex items-center gap-1 max-sm:gap-0">
                  <Button
                    variant={listening ? "destructive" : "ghost"}
                    size="icon"
                    aria-label={listening ? "Stop listening" : "Speak"}
                    title={listening ? "Stop listening" : "Speak"}
                    aria-pressed={listening}
                    onClick={() => (listening ? stopVoice.current?.() : listen())}
                    style={
                      listening
                        ? ({ "--level": level } as React.CSSProperties)
                        : undefined
                    }
                    className={cn(
                      "rounded-full",
                      listening ? "mic-live" : "text-muted-foreground",
                    )}
                  >
                    {listening ? <Square /> : <Mic />}
                  </Button>
                  {(text || result) && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="rounded-full text-muted-foreground max-sm:px-2"
                      disabled={busy}
                      title="Clear"
                      onClick={async () =>
                        (await confirm({
                          title: "Clear this dump?",
                          text: "The text and what Format made of it can't come back.",
                          action: "Clear",
                        })) && void clear()
                      }
                    >
                      <X className="sm:hidden" />
                      <span className="max-sm:sr-only">Clear</span>
                    </Button>
                  )}
                  {LOCAL && (
                    <div
                      className="relative max-sm:hidden"
                      onBlur={(e) =>
                        !e.currentTarget.contains(e.relatedTarget) &&
                        setDemos(false)
                      }
                    >
                      <Button
                        variant="ghost"
                        size="sm"
                        className="rounded-full text-muted-foreground"
                        disabled={busy || !state}
                        aria-haspopup="menu"
                        aria-expanded={demos}
                        onClick={() => setDemos(!demos)}
                      >
                        Demo
                      </Button>
                      {demos && (
                        <div
                          role="menu"
                          aria-label="Demo dumps"
                          className="demo-menu"
                        >
                          {DEMOS.map((d) => (
                            <button
                              key={d.name}
                              type="button"
                              role="menuitem"
                              onClick={() => demo(d.text)}
                            >
                              {d.name}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
                <div className="ml-auto flex items-center gap-1 max-sm:gap-0">
                  <div role="radiogroup" aria-label="Format as" className="shapes" onKeyDown={(e) => radioKeys(e, (i) => setKind(SHAPES[i]!.kind))}>
                    {SHAPES.map((s) => (
                      <button
                        key={s.kind}
                        type="button"
                        role="radio"
                        tabIndex={kind === s.kind ? 0 : -1}
                        aria-checked={kind === s.kind}
                        onClick={() => setKind(s.kind)}
                      >
                        {s.name}
                      </button>
                    ))}
                  </div>
                  <Button
                    className="rounded-full px-4 max-sm:px-3"
                    disabled={busy || !text.trim()}
                    onClick={() => void run()}
                  >
                    {busy ? "Formatting" : "Format"}
                  </Button>
                </div>
              </>
            ) : (
              <p className="px-2 text-meta text-muted-foreground">View only</p>
            )}
          </footer>
        </section>
        {problem && (
          <p className="px-1 pt-3 text-meta text-destructive">{problem}</p>
        )}
      </div>
      <div className="result-side">
        {result ? (
          <>
            <Result key={result.id} output={result} />
            {!problem && note && (
              <p className="pt-2 text-meta text-muted-foreground">{note}</p>
            )}
          </>
        ) : (
          <p className="result-empty">
            {busy
              ? "Formatting…"
              : "What Format makes of your dump shows up here."}
          </p>
        )}
      </div>
    </main>
  );
}

function Page({
  worker,
  local,
  problem,
  moveIn,
}: {
  worker?: LiveWorker;
  local?: string;
  problem?: string;
  moveIn?: string[];
}) {
  if (worker) return <LiveDump worker={worker} moveIn={moveIn} />;
  if (local) return <LocalDump key={local} storage={local} />;
  return (
    <p className="px-gutter pt-[12vh] text-center text-body text-muted-foreground">
      {problem}
    </p>
  );
}

/**
 * The file Alto opened the app on, or one the person picks; signed out with no file, a dump kept in this browser.
 * This browser's storage is only a cache (Safari wipes it at every quit): Alto moves a file on this device to the
 * person's host as soon as one takes it, and what this browser kept moves into the file.
 */
async function start(): Promise<{
  worker?: LiveWorker;
  local?: string;
  problem?: string;
  moveIn?: string[];
}> {
  const signedOut = (e: unknown) =>
    e instanceof CloudError && e.code === "signed-out";
  let id: string | undefined;
  const moveIn: string[] = [];
  try {
    const file = await alto.liveFile();
    // A file kept on this device (signed out of the cloud) has no LiveWorker behind it: Alto moves it to the person's
    // host when one takes it, and its dump goes with it (below). Until then its dump stays in this browser.
    if (file && !file.actor) return { local: localKey(file.id) };
    id = file?.actor ?? (await alto.files.open({ kind: "BrainDump" }))?.ids[0];
    // What this browser kept for the file while it was on this device: moved in now, or on a later open when a move
    // failed or was cut short. It stays here until it is in the file.
    if (file) moveIn.push(localKey(file.id));
  } catch (e) {
    if (signedOut(e)) return { local: localKey() };
    return { problem: `Open Brain Dump from Alto. (${errorText(e)})` };
  }
  if (!id) return { problem: "Open a Brain Dump file from Alto's Home." };
  try {
    const worker = await alto.liveWorkers.open(id);
    // The dump made signed out with no file goes into the person's own file, never one shared with them.
    if (worker.roles.includes("owner")) moveIn.push(localKey());
    return { worker, moveIn };
  } catch (e) {
    // Signed out too: a dump kept here in its place would pass for the file. In a tab Alto says so over the page, with
    // Sign in.
    return { problem: errorText(e) };
  }
}

void start().then((shown) =>
  createRoot(document.getElementById("root")!).render(<Page {...shown} />),
);
