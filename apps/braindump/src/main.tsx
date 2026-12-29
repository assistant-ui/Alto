// Brain Dump's page, kept to one thing: a box that takes what you say or type, a Format button with four shapes to
// pick from, and the result beside it (one at a time: a new one replaces the last). The dump and its formatted versions are the file's Statewire host's (backend/src/host.ts), live for
// everyone on the file. Speech comes as text from Alto (alto.voice), and the formatting from Alto's AI (format.ts).
// Drawn with alto-ui, as the other apps are. A prototype.
import "./styles.css";
import { alto, CloudError, type LiveFile, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { onPageAway } from "alto-ui/on-page-away";
import { AppName } from "alto-ui/app-name";
import { Button, cn, confirm } from "alto-ui";
import { leftOf } from "alto-ui/as-seen";
import { carriedOut, errorText, refusedAs } from "alto-ui/error-text";
import { radioKeys } from "alto-ui/keys";
import { Offline, useCanWrite, Waiting } from "alto-ui/live";
import { useMoveIn, useMoveSend, type MoveIn, type MoveWords } from "alto-ui/move-in";
import { MoveNotes } from "alto-ui/move-notes";
import { useOnce } from "alto-ui/once";
import { fullNote, goneNote, sameItems, useKept } from "alto-ui/shared-kept";
import { copyText } from "alto-ui/clipboard";
import { useCopy } from "alto-ui/use-copy";
import { Copy, Mic, Square, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire, type StatewireClient } from "statewire";
import type { Commands, Kind, Output, State, Wrote } from "../backend/src/host";
import { below, lay, layAgain } from "alto-ui/lay";
import { holds } from "alto-ui/rebase";
import { format } from "./format";
import { evaluationOf, type NoteType, optionParts, untagged } from "./prompt";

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
  const { said, copy } = useCopy(asText(output));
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
        onClick={copy}
      >
        <Copy />
        {said ?? "Copy"}
      </Button>
    </article>
  );
}

/** What the page works on: the dump with its results, and the three things done to it. */
type Source = {
  state: State | undefined;
  commands: {
    [K in "write" | "add" | "remove" | "clear"]: (
      ...args: Parameters<Commands[K]>
    ) => Promise<unknown>;
  };
  outbox: Pick<StatewireClient.Outbox, "entries" | "remove">;
};

/** The file's own dump, live for everyone on it. `moveIn`: where this browser kept dumps, to move into it (moveOf). */
function LiveDump({ worker, moveIn = [] }: { worker: LiveWorker; moveIn?: string[] }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, getState, commands, invoke, connection, outbox } = useStatewire<State | undefined, Commands>({ transport });
  const sendMove = useMoveSend({ invoke, outbox, connection });
  const canEdit = useCanWrite(worker);
  /** What came of copying a dump too long to move: its notice says it, and stays, as the dump is only here. */
  const [said, setSaid] = useState<string>();
  useEffect(() => {
    if (!said) return;
    const soon = setTimeout(() => setSaid(undefined), 3000);
    return () => clearTimeout(soon);
  }, [said]);
  const copyLong = (text: string) => void copyText(text).then(() => setSaid("Copied"), () => setSaid("Couldn't copy"));
  const moved = useMoveIn(!!state, () => moveIn.map((key) => moveOf(key, worker.id, () => getState()!, (...dump) => sendMove("takeIn", ...dump), copyLong)), MOVE_WORDS);
  const toast = moved.toast?.action?.stays && said ? { ...moved.toast, action: { ...moved.toast.action, label: said } } : moved.toast;
  if (!state) return <Waiting connection={connection} worker={worker} loading="Loading the dump…" failed="The dump didn't load." />;
  return (
    <>
      <Offline connection={connection} unsaved={canEdit} className="mx-auto mt-3 max-w-2xl px-gutter" />
      <MoveNotes moved={{ ...moved, toast }} />
      <Dump state={state} commands={commands} outbox={outbox} canEdit={canEdit} />
    </>
  );
}

/** The longest dump a file takes (the host's MAX_CHARS). */
const MAX_CHARS = 100_000;

/**
 * How the dump this browser kept under `key` (a file on this device before it moved to the person's host, or one made
 * signed out with no file) moves into the file `to` (alto-ui/move-in): all of it in one command, which puts its text
 * and its formatted versions below the file's own (Commands.takeIn). What the file has already isn't added twice.
 */
function moveOf(key: string, to: string, file: () => State, takeIn: (...args: Parameters<Commands["takeIn"]>) => Promise<unknown>, copy: (text: string) => void): MoveIn {
  return {
    key,
    to,
    read() {
      const dump = kept(key);
      return dump && { parts: [...(dump.text.trim() ? [{ id: "text", what: dump.text }] : []), ...[...dump.outputs].reverse().map((o) => ({ id: `output:${o.id}`, what: { kind: o.kind, title: o.title, items: o.items } }))] };
    },
    cant() {
      const text = kept(key)?.text ?? "";
      if (below(file().text, text).length <= MAX_CHARS) return undefined;
      return { text: "A dump you made signed out is only on this device", detail: "It is too long to add to this file.", action: { label: "Copy it", stays: true, run: () => copy(text) } };
    },
    empty: () => !file().text.trim() && !file().outputs.length,
    // An output gets another id there, so what was changed here since is added again.
    there: () => undefined,
    next: (left) => left,
    add: (parts) => takeIn(parts.flatMap((p) => (typeof p.what === "string" ? [p.what] : []))[0] ?? "", parts.flatMap((p) => (typeof p.what === "string" ? [] : [p.what as Output]))),
    drop: () => localStorage.removeItem(key),
  };
}

const MOVE_WORDS: MoveWords = {
  moving: "Moving your dump from this device…",
  parts: "A dump",
  where: "Its text goes below the text that is there.",
  file: "this file",
  elsewhere: { text: "Part of a dump you made signed out may still be only on this device", detail: "To finish, open the file it was moving into in this browser." },
};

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

/** Nothing waits to be sent where nothing is sent. */
const NO_OUTBOX: Source["outbox"] = { entries: [], remove: () => {} };

/**
 * A dump kept in this browser only, under `storage`: a file on this device, which has no LiveWorker behind it (signed
 * out of Alto Cloud). Speaking and formatting work the same; nothing is shared and agents can't reach it. Every window
 * that has it open shares it (alto-ui/shared-kept).
 */
function LocalDump({ storage }: { storage: string }) {
  const [state, change, unkept] = useKept<State>(storage, dumpIn, () => ({ text: "", rev: 0, outputs: [] }));
  const [commands] = useState<Source["commands"]>(() => {
    return {
      // As the file does (Commands.write): over another window's newer text it isn't saved, and that is answered.
      write: async (text, base) => {
        let wrote: Wrote | undefined;
        /** The text this one was written over; none where it wasn't taken. */
        let over: string | undefined;
        change((s) => {
          const rev = s.rev ?? 0;
          if (!wrote) {
            wrote = rev === base ? { rev: rev + 1 } : { rev, ...(s.text !== text && { text: s.text }) };
            if (rev === base) over = s.text;
          }
          if (over === undefined) return s;
          if (rev === base && s.text === over) return { ...s, text, rev: rev + 1 };
          // Laid again over what another window wrote since (alto-ui/shared-kept): it was answered as saved, so it stays, beside theirs.
          return holds(over, text, s.text) ? s : { ...s, text: layAgain(over, text, s.text), rev: rev + 1 };
        });
        return wrote!;
      },
      add: async (kind, title, items, alone) => {
        // Made once: a change may be laid again over what another window wrote. Two windows can make one in the same
        // millisecond.
        const made = { id: Date.now() + Math.random(), kind, title, items, at: Date.now() };
        change((s) => (s.outputs.some((o) => o.id === made.id) ? s : { ...s, outputs: [made, ...(alone ? [] : s.outputs)] }));
      },
      remove: async (id) =>
        change((s) => ({
          ...s,
          outputs: s.outputs.filter((o) => o.id !== id),
        })),
      clear: async () => change((s) => ({ ...s, outputs: [] })),
    };
  });
  const note = unkept && (unkept === "gone" ? goneNote : fullNote)("dump");
  return <Dump state={state} commands={commands} outbox={NO_OUTBOX} unkept={note && `${note.text}. ${note.detail}`} />;
}

/** `canEdit`: false for a viewer, who reads the dump and its result and changes nothing. `unkept`: that this browser hasn't kept the last changes, while it hasn't. */
function Dump({ state, commands, outbox, canEdit = true, unkept: stays }: Source & { canEdit?: boolean; unkept?: string }) {
  const [text, setText] = useState("");
  /** What is in the box. */
  const latest = useRef("");
  /** The file's text this page last took or saved, which the box is changed from, and its revision. */
  const base = useRef<{ text: string; rev?: number }>({ text: "" });
  /** The save on its way. One at a time: until it is answered, whose text the file has can't be told. */
  const saving = useRef<Promise<void>>(undefined);
  /** This page's id for the file, and how many saves it has sent: a save sent again goes in once (Commands.write). */
  const [page] = useState(() => crypto.randomUUID());
  const count = useRef(0);
  /** A save whose answer never came: sent again as it was before anything else, so it is known whether the file has it. */
  const unsure = useRef<{ sent: string; over: { text: string; rev?: number }; n: number }>(undefined);
  const newest = useRef(state);
  newest.current = state;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const box = useRef<HTMLTextAreaElement>(null);
  /** Whether words are being composed in the box (Japanese, Chinese, an accent), and the file's text that came meanwhile: the box isn't touched until they are. */
  const composing = useRef(false);
  const held = useRef<{ text: string; rev?: number }>(undefined);
  const stopVoice = useRef<(() => void) | null>(null);
  const [kind, setKind] = useState<Kind>("stickies");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [note, setNote] = useState<string>();
  const [listening, setListening] = useState(false);
  const [partial, setPartial] = useState("");
  const [level, setLevel] = useState(0);
  /** Format and Clear, as one: whichever is pressed last wins. */
  const once = useOnce(outbox);
  /** The last result Format made and couldn't keep: Format again with the same text and shape keeps it, no new AI call. */
  const unkept = useRef<{ kind: Kind; text: string; made: Awaited<ReturnType<typeof format>> }>(undefined);

  /**
   * Puts `next` in the box: all that isn't typed there goes in through this. `move` takes an offset in the box to the new
   * text, for the selection. At once, not when React draws: a key pressed before that would send the box as it was, and
   * take out what just came, or bring back what just went.
   */
  const fill = useCallback((next: string, move = (offset: number) => Math.min(offset, next.length)) => {
    const el = box.current;
    if (el && el.value !== next) {
      const { selectionStart: start, selectionEnd: end, value } = el;
      const [from, to] = [move(start), move(end)];
      el.value = next;
      // Words picked that changed are picked no more: typing would take out what isn't seen yet.
      if (document.activeElement === el) el.setSelectionRange(next.slice(from, to) === value.slice(start, end) ? from : to, to);
    }
    latest.current = next;
    setText(next);
  }, []);

  /** The file's text, first or as somebody else changed it: what was changed here and isn't saved is laid over it (lay). */
  const hear = useCallback((theirs: string, rev: number | undefined) => {
    if (composing.current) return void (held.current = { text: theirs, rev });
    if (theirs === base.current.text && rev === base.current.rev) return;
    // One from before the last save's answer.
    if (rev !== undefined && base.current.rev !== undefined && rev < base.current.rev) return;
    const both = lay(base.current.text, latest.current, theirs);
    base.current = { text: theirs, rev };
    if (both.text !== latest.current) {
      fill(both.text, both.move);
    }
    if (both.text !== theirs) soon.current();
  }, [fill]);
  const hearNewest = useCallback(() => {
    const now = newest.current;
    if (!now || saving.current) return;
    if (unsure.current) return soon.current();
    hear(now.text, now.rev);
  }, [hear]);
  useEffect(hearNewest, [state, hearNewest]);

  /** Saves a moment from now; one that waits already isn't put off by what others write, only by more typing (change). */
  const soon = useRef(() => {});
  soon.current = () => {
    timer.current ??= setTimeout(() => void saveNow.current(), SAVE_AFTER_MS);
  };
  const save = useCallback(async (): Promise<void> => {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (saving.current) return saving.current.then(() => saveNow.current());
    if (!unsure.current && latest.current === base.current.text) return;
    const { sent, over, n } = unsure.current ?? { sent: latest.current, over: base.current, n: ++count.current };
    const had = newest.current?.rev;
    let again = false;
    saving.current = commands.write(sent, over.rev, page, n).then(
      (answer) => {
        const { rev, text: theirs } = answer as Partial<Wrote>;
        unsure.current = undefined;
        setProblem(undefined);
        if (theirs !== undefined) return hear(theirs, rev);
        base.current = { text: sent, rev };
        again = latest.current !== sent;
      },
      (e: unknown) => {
        // Not in the file for sure: the box keeps it, and the next change, or the file's next text, saves it again.
        unsure.current = carriedOut(e) ? { sent, over, n } : undefined;
        setProblem(errorText(e));
      },
    );
    await saving.current;
    saving.current = undefined;
    // Asked again with the next change, or now when something came from the file meanwhile.
    if (unsure.current) return newest.current?.rev === had ? undefined : soon.current();
    if (again) soon.current();
    // What came while it was on its way; a file from before revisions is heard with its next change.
    if (newest.current?.rev !== undefined) hearNewest();
  }, [commands, page, hear, hearNewest]);
  const saveNow = useRef(save);
  saveNow.current = save;

  // What was typed in the last moment goes with the page, or as it is hidden: a phone ends such a page without a word.
  useEffect(() => {
    // No time to ask about one without an answer first: over the text it was written on, as it is.
    const leave = () => void (unsure.current && !saving.current ? commands.write(latest.current, base.current.rev, page, ++count.current).catch(() => {}) : saveNow.current());
    return onPageAway(() => void saveNow.current(), leave);
  }, [commands, page]);

  /** The box was changed here: saved a moment after the last change. */
  const changed = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    soon.current();
  }, []);

  /** What is typed: the box has it already. */
  const change = (next: string) => {
    latest.current = next;
    setText(next);
    changed();
  };

  /** A finished phrase from the microphone, added to the end of the dump. */
  const heard = useCallback(
    (phrase: string) => {
      const said = phrase.trim();
      if (!said) return;
      const before = latest.current;
      const next = before && !/\s$/.test(before) ? `${before} ${said}` : before + said;
      // Who writes at the end goes on after it.
      fill(next, (offset) => (offset < before.length ? offset : next.length));
      changed();
    },
    [fill, changed],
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
    fill(text);
    changed();
    void run();
  }

  async function run() {
    setBusy(true);
    setProblem(undefined);
    setNote(undefined);
    const saw = newest.current?.outputs.map((o) => o.id) ?? [];
    try {
      const text = latest.current.trim();
      const kept = unkept.current;
      const made = kept && kept.kind === kind && kept.text === text ? kept.made : await format(kind, text);
      unkept.current = { kind, text, made };
      // One result at a time: the new one takes the old one's place, also one of a try nobody answered.
      await once("result", (id, n) => commands.add(kind, made.title, made.items, true, id, n, saw), { lastWins: true });
      unkept.current = undefined;
      setNote(made.note);
    } catch (e) {
      setProblem(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  /** The versions there were when Clear was pressed, by id: gone from the page at once, though the file is told later. */
  const [cleared, setCleared] = useState<number[]>([]);

  /** Start over: an empty box and no result. */
  async function clear() {
    // Those there are now: one that comes while this is on its way stays.
    const saw = newest.current?.outputs.map((o) => o.id) ?? [];
    setCleared((before) => [...before, ...saw]);
    stopVoice.current?.();
    fill("");
    setPartial("");
    setNote(undefined);
    // Its place among the presses is this one, also when the text's save takes long: a Format pressed since comes after it.
    await once("result", async (id, n) => (await save(), commands.clear(id, n, saw)), { lastWins: true }).catch((e: unknown) => {
      if (refusedAs(e) === "overtaken") return;
      setProblem(errorText(e));
      setCleared((all) => all.filter((id) => !saw.includes(id)));
    });
  }

  const result = leftOf(state?.outputs ?? [], cleared)[0];

  return (
    <main className="page mx-auto px-gutter pb-16 text-body">
      <h1 className="sr-only"><AppName /></h1>
      <div className="dump-side">
        <section
          aria-label="Your dump"
          className={cn("dump-box", listening && "dump-box-live")}
        >
          <textarea
            ref={box}
            aria-label="Dump"
            placeholder={canEdit ? "What's on your mind?" : undefined}
            value={text}
            maxLength={MAX_CHARS}
            disabled={!state}
            readOnly={!canEdit}
            onChange={(e) => change(e.target.value)}
            onCompositionStart={() => (composing.current = true)}
            onCompositionEnd={(e) => {
              // At once, not in a timer: the next word may begin with the same key. The box has the finished word already.
              composing.current = false;
              if (e.currentTarget.value !== latest.current) change(e.currentTarget.value);
              const now = held.current;
              held.current = undefined;
              if (now && !saving.current && !unsure.current) hear(now.text, now.rev);
              hearNewest();
            }}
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
        {stays && (
          <p role="alert" className="px-1 pt-3 text-meta text-destructive">{stays}</p>
        )}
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
  let file: LiveFile | undefined;
  try {
    file = await alto.liveFile();
    // A file kept on this device (signed out of the cloud) has no LiveWorker behind it: Alto moves it to the person's
    // host when one takes it, and its dump goes with it (below). Until then its dump stays in this browser.
    if (file && !file.actor) return { local: localKey(file.id) };
    id = file?.actor ?? (await alto.files.open({ kind: "BrainDump" }))?.ids[0];
  } catch (e) {
    if (signedOut(e)) return { local: localKey() };
    return { problem: `Open Brain Dump from Alto. (${errorText(e)})` };
  }
  if (!id) return { problem: "Open a Brain Dump file from Alto's Home." };
  try {
    const worker = await alto.liveWorkers.open(id);
    // Only into the person's own file, never one shared with them: what the file kept here while it was on this device,
    // then the dump made signed out with no file.
    const keys = worker.roles.includes("owner") ? [...(file ? [localKey(file.id)] : []), localKey()] : [];
    return { worker, moveIn: keys.filter((key) => localStorage.getItem(key)) };
  } catch (e) {
    // Signed out too: a dump kept here in its place would pass for the file. In a tab Alto says so over the page, with
    // Sign in.
    return { problem: errorText(e) };
  }
}

void start().then((shown) =>
  createRoot(document.getElementById("root")!).render(<Page {...shown} />),
);
