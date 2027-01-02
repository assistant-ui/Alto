// Brain Dump's page, kept to one thing: a box that takes what you say or type, a Format button with four shapes to
// pick from, and the result beside it (one at a time: a new one replaces the last). The dump and its formatted versions are the file's Statewire host's, live for
// everyone on the file. Speech comes as text from Alto (alto.voice), and the formatting from Alto's AI.
// Drawn with alto-ui, as the other apps are. A prototype.
import "./styles.css";
import { alto, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { useKeepUnsent } from "../../shared/use-keep-unsent";
import { dropDeleted, openBoard, type BoardFile } from "../../shared/board-file";
import { tryAgain } from "../../shared/open-file";
import { AppName } from "alto-ui/app-name";
import { Button, cn, confirm } from "alto-ui";
import { leftOf } from "alto-ui/as-seen";
import { copyText } from "alto-ui/clipboard";
import { errorText, refusedAs } from "alto-ui/error-text";
import { ErrorLine } from "alto-ui/kit/error-line";
import { radioKeys } from "alto-ui/keys";
import { useCanWrite, Waiting } from "alto-ui/live";
import { useMoveIn, useMoveSend } from "alto-ui/move-in";
import { MoveNotes } from "alto-ui/move-notes";
import { useOnce } from "alto-ui/once";
import { tooLong } from "alto-ui/too-long";
import { Mic, Square, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire } from "statewire";
import type { Commands, Kind, State } from "../backend/src/host";
import { format } from "./format";
import { MAX_CHARS, MOVE_WORDS, moveOf, type Source, useLocalDump } from "./local";
import { Result } from "./results";
import { forgetLong, useDumpSync } from "./use-dump-sync";
import { useVoice } from "./voice";

dropDeleted("braindump", forgetLong);

const SHAPES: { kind: Kind; name: string }[] = [
  { kind: "stickies", name: "Stickies" },
  { kind: "bullets", name: "Bullets" },
  { kind: "writeup", name: "Write-up" },
  { kind: "evaluate", name: "Evaluate" },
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

/** The file's own dump, live for everyone on it. `moveIn`: where this browser kept dumps, to move into it (moveOf). */
function LiveDump({ worker, moveIn = [] }: { worker: LiveWorker; moveIn?: string[] }) {
  // Its text goes in whole, over the one it was changed from alone: else the answer has the one that is there.
  const kept = useKeepUnsent<Commands>(worker, ({ method, params }, answer) => (method === "write" && (!answer || "text" in answer) ? { dump: params[0] } : answer ? undefined : {}));
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, getState, commands, invoke, connection, outbox } = useStatewire<State | undefined, Commands>({ transport, ...kept.keeps });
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
      <MoveNotes moved={{ ...moved, toast }} more={kept} connection={connection} canEdit={canEdit} />
      <Dump file={worker.id} state={state} commands={commands} outbox={outbox} canEdit={canEdit} />
    </>
  );
}

function LocalDump({ storage }: { storage: string }) {
  const local = useLocalDump(storage);
  return <Dump file={storage} {...local} />;
}

/** `canEdit`: false for a viewer, who reads the dump and its result and changes nothing. `unkept`: that this browser hasn't kept the last changes, while it hasn't. */
function Dump({ file, state, commands, outbox, canEdit = true, unkept: stays }: Source & { file: string; canEdit?: boolean; unkept?: string }) {
  const newest = useRef(state);
  newest.current = state;
  const [kind, setKind] = useState<Kind>("stickies");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [note, setNote] = useState<string>();
  /** Format and Clear, as one: whichever is pressed last wins. */
  const once = useOnce(outbox);
  /** The last result Format made and couldn't keep: Format again with the same text and shape keeps it, no new AI call. */
  const [unkept, setUnkept] = useState<{ kind: Kind; text: string; made: Awaited<ReturnType<typeof format>> }>();

  const sync = useDumpSync({ file, state, commands });
  const voice = useVoice({ onPhrase: sync.appendPhrase, onProblem: setProblem });
  // A viewer has no Stop button: a role taken mid-session stops the microphone, and the last words stay to be copied.
  useEffect(() => {
    if (!canEdit) voice.stop();
  }, [canEdit, voice.stop]);

  /** Local only: fills the box with one of the demo dumps and formats it. */
  const [demos, setDemos] = useState(false);
  function demo(text: string) {
    setDemos(false);
    voice.stop();
    sync.fill("typed", text);
    sync.changed();
    void run();
  }

  async function run() {
    setBusy(true);
    setProblem(undefined);
    setNote(undefined);
    const saw = newest.current?.outputs.map((o) => o.id) ?? [];
    try {
      const text = sync.latest.current.trim();
      const made = unkept?.kind === kind && unkept.text === text ? unkept.made : await format(kind, text);
      setUnkept({ kind, text, made });
      // One result at a time: the new one takes the old one's place, also one of a try nobody answered.
      await once("result", (id, n) => commands.add(kind, made.title, made.items, true, id, n, saw), { lastWins: true });
      setUnkept(undefined);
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
    // Those there are as it asks: one that comes meanwhile, or while this is on its way, stays.
    const saw = newest.current?.outputs.map((o) => o.id) ?? [];
    const heard = sync.heard.current;
    if (!(await confirm({ title: "Clear this dump?", text: "The text and what Format made of it can't come back.", action: "Clear" }))) return;
    setProblem(undefined);
    if (sync.latest.current && sync.heard.current !== heard) {
      return setProblem("Somebody changed the dump since, so it stays.");
    }
    setCleared((before) => [...before, ...saw]);
    setUnkept(undefined);
    voice.drop();
    sync.fill("forget", "");
    setNote(undefined);
    // Its place among the presses is this one, also when the text's save takes long: a Format pressed since comes after it.
    // Sent now, not behind the text's answer: a page reloaded before that answer has only what was sent.
    await once("result", (id, n) => (void sync.save(), commands.clear(id, n, saw)), { lastWins: true }).catch((e: unknown) => {
      if (refusedAs(e) === "overtaken") return;
      setProblem(errorText(e));
      setCleared((all) => all.filter((id) => !saw.includes(id)));
    });
  }

  const long = tooLong(sync.text.length, MAX_CHARS, "save it");
  // Text too long is saved nowhere, and what Format is making, or made and couldn't keep, goes with the page: Alto keeps it.
  const onlyHere = !!long || busy || (unkept?.kind === kind && unkept.text === sync.text.trim());
  useEffect(() => (onlyHere ? alto.onRestart(() => false) : undefined), [onlyHere]);
  const result = leftOf(state?.outputs ?? [], cleared)[0];

  return (
    <main className="page mx-auto px-gutter pb-16 text-body">
      <h1 className="sr-only"><AppName /></h1>
      <div className="dump-side">
        <section
          aria-label="Your dump"
          className={cn("dump-box", voice.listening && "dump-box-live")}
        >
          <textarea
            ref={sync.box}
            aria-label="Dump"
            placeholder={canEdit ? "What's on your mind?" : undefined}
            value={sync.typed}
            aria-invalid={!!long || undefined}
            disabled={!state}
            readOnly={!canEdit}
            onChange={(e) => sync.change(e.target.value)}
            {...sync.editorFocus}
            onCompositionStart={sync.onCompositionStart}
            onCompositionEnd={sync.onCompositionEnd}
          />
          {long && <p role="status" className="px-5 pt-1 pb-2 text-meta text-destructive">{long}</p>}
          {(sync.said || voice.partial) && (
            <p className="px-5 pb-2 text-[17px] leading-7 text-muted-foreground">
              {[sync.said, voice.partial].filter(Boolean).join(" ")}
            </p>
          )}
          <footer className="dump-foot">
            {canEdit ? (
              <>
                <div className="flex items-center gap-1 max-sm:gap-0">
                  <Button
                    variant={voice.listening ? "destructive" : "ghost"}
                    size="icon"
                    aria-label={voice.listening ? "Stop listening" : "Speak"}
                    title={voice.listening ? "Stop listening" : "Speak"}
                    aria-pressed={voice.listening}
                    onClick={() => (voice.listening ? voice.stop() : voice.listen())}
                    style={
                      voice.listening
                        ? ({ "--level": voice.level } as React.CSSProperties)
                        : undefined
                    }
                    className={cn(
                      "rounded-full",
                      voice.listening ? "mic-live" : "text-muted-foreground",
                    )}
                  >
                    {voice.listening ? <Square /> : <Mic />}
                  </Button>
                  {(sync.text || result) && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="rounded-full text-muted-foreground max-sm:px-2"
                      disabled={busy}
                      title="Clear"
                      onClick={() => void clear()}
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
                    disabled={busy || !sync.text.trim() || !!long}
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
          <ErrorLine className="px-1 pt-3 text-meta">{stays}</ErrorLine>
        )}
        {sync.problem && sync.problem !== problem && (
          <ErrorLine className="px-1 pt-3 text-meta">{sync.problem}</ErrorLine>
        )}
        {problem && (
          <ErrorLine className="px-1 pt-3 text-meta">{problem}</ErrorLine>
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

function Page(shown: BoardFile) {
  if ("worker" in shown) return <LiveDump worker={shown.worker} moveIn={shown.moveIn} />;
  if ("local" in shown) return <LocalDump key={shown.local} storage={shown.local} />;
  return (
    <div className="px-gutter pt-[12vh] text-center text-body text-muted-foreground">
      <p>{shown.problem}</p>
      {shown.retry && (
        <Button variant="secondary" className="mt-4" onClick={tryAgain(shown.retry, show)}>
          Try again
        </Button>
      )}
    </div>
  );
}

async function start(): Promise<BoardFile> {
  return (
    (await openBoard("BrainDump", {
      storageKey: "braindump",
      again: start,
      hasKept: (key) => !!localStorage.getItem(key),
    })) ?? { problem: "Open a Brain Dump file from Alto's Home." }
  );
}

const root = createRoot(document.getElementById("root")!);
const show = (shown: BoardFile) => root.render(<Page {...shown} />);
void start().then(show);
