// Slides' page: the file's deck, live for everyone on the file. The deck and the commands are the file's Statewire
// host's, over cloudTransport; a slide an agent adds shows the moment it is added. Three views:
// the deck (every slide, small), Edit (the Markdown beside the slide the caret is in) and Present (one slide filling
// the frame). Drawn with alto-ui, as the Baseline is: quiet.
import "./styles.css";
import type { LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { AppName } from "alto-ui/app-name";
import { ErrorLine } from "alto-ui/kit/error-line";
import { Toasts } from "alto-ui/kit/toasts";
import { Button } from "alto-ui";
import { useCanWrite, Waiting } from "alto-ui/live";
import { keepScroll } from "alto-ui/places";
import { Unsaved } from "alto-ui/unsaved";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire } from "statewire";
import { useKeepUnsent } from "../../shared/use-keep-unsent";
import { openAppFile, tryAgain, type Opened } from "../../shared/open-file";
import { startOf, titleOf } from "../shared/deck";
import type { Commands, State } from "../backend/src/host";
import { Present, Slide } from "./present";
import { useDeckEditor } from "./use-deck-editor";

function Thumbnail({ text, number, onOpen }: { text: string; number: number; onOpen: () => void }) {
  const [long, setLong] = useState(false);
  const title = titleOf(text);
  return (
    <li>
      <button type="button" onClick={onOpen} className="group block w-full rounded-lg text-left outline-none" aria-label={`Present from slide ${number}${title ? `: ${title}` : ""}`}>
        <div className="pointer-events-none overflow-hidden rounded-lg border group-hover:border-foreground/30 group-focus-visible:ring-3 group-focus-visible:ring-ring/50" inert>
          <Slide text={text} onOverflow={setLong} />
        </div>
        <p className="flex items-baseline gap-2 pt-1.5 text-meta">
          <span className="font-mono text-muted-foreground tabular-nums">{number}</span>
          <span className="min-w-0 flex-1 truncate">{title ?? (text ? "" : "Empty slide")}</span>
          {long && <span className="text-destructive">Too long</span>}
        </p>
      </button>
    </li>
  );
}

function Deck({ worker }: { worker: LiveWorker }) {
  const kept = useKeepUnsent<Commands>(worker, ({ method, params }, answer) => (answer || method !== "write" ? undefined : { deck: params[0] }));
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, commands, connection } = useStatewire<State | undefined, Commands>({ transport, ...kept.keeps });
  const canEdit = useCanWrite(worker);
  const [editing, setEditing] = useState(false);
  const [presenting, setPresenting] = useState<number>();
  const thumbnails = useRef<HTMLOListElement>(null);
  const focusOnExit = useRef<number>(undefined);
  const ed = useDeckEditor({ state, commands, connection, canEdit, editing: editing && presenting === undefined });

  // A deck emptied while it was shown (by someone else): nothing left to present.
  useEffect(() => {
    if (!ed.slides.length) setPresenting(undefined);
  }, [ed.slides.length]);

  const listed = !!state && !editing && presenting === undefined;
  useLayoutEffect(() => (listed ? keepScroll(worker.id) : undefined), [listed]);

  useLayoutEffect(() => {
    const at = focusOnExit.current;
    focusOnExit.current = undefined;
    if (at !== undefined) thumbnails.current?.children[at]?.querySelector("button")?.focus();
  }, [presenting]);

  if (!state) {
    return (
      <Bare>
        <Waiting connection={connection} worker={worker} loading="Loading the deck…" failed="The deck didn't load." />
      </Bare>
    );
  }

  const notice = ed.lost && (
    <div role="alert" className="mx-gutter mt-3 grid gap-2 rounded-lg border px-3 py-2.5 text-meta">
      <p>Someone else changed the same lines while you edited, and their edit replaced yours. Yours is here until you dismiss this.</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={ed.toggleYours}>
          {ed.yours === undefined ? "Show yours" : "Hide yours"}
        </Button>
        {canEdit && (
          <Button size="sm" variant="secondary" onClick={() => void ed.putBack()}>
            Put yours back
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={ed.dismissLost}>
          Dismiss
        </Button>
      </div>
      {ed.yours !== undefined && <textarea readOnly aria-label="Your version" value={ed.yours} className="h-48 resize-y rounded-md border bg-transparent px-2 py-1.5 font-mono text-meta leading-5" />}
    </div>
  );
  const agentNotice = ed.byAgent && (
    <div role="status" className="mx-gutter mt-3 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2.5 text-meta">
      <p className="flex-1">An agent changed the deck.</p>
      <Button size="sm" variant="secondary" onClick={() => void ed.restoreDeck()}>
        Restore previous version
      </Button>
      <Button size="sm" variant="ghost" onClick={ed.dismissAgent}>
        Dismiss
      </Button>
    </div>
  );

  if (presenting !== undefined && ed.slides.length) {
    return (
      <Present
        slides={ed.slides}
        start={presenting}
        onExit={(at) => {
          setPresenting(undefined);
          if (editing) ed.pickSlide(at);
          else focusOnExit.current = at;
        }}
      />
    );
  }

  const header = (
    <header className="sticky top-0 z-10 flex h-bar items-center gap-2 border-b bg-background px-gutter">
      <h1 className="text-title"><AppName /></h1>
      <span className="min-w-0 flex-1 truncate text-meta text-muted-foreground tabular-nums">
        {editing && ed.slides.length ? `Slide ${ed.current + 1} of ${ed.slides.length}` : ed.slides.length === 1 ? "1 slide" : `${ed.slides.length} slides`}
      </span>
      {/* Done stays for someone whose role went to viewer while they edited, to get back to the deck. */}
      {(canEdit || editing) && (
        <Button
          variant="secondary"
          onClick={() => {
            if (editing) ed.flush();
            setEditing(!editing);
          }}
        >
          {editing ? "Done" : "Edit"}
        </Button>
      )}
      <Button disabled={!ed.slides.length} onClick={() => setPresenting(editing ? ed.current : 0)}>
        Present
      </Button>
    </header>
  );

  // Not once the file has the draft after all, as another window or a save whose answer was lost left it.
  const unsaved = ed.refusal && ed.draft !== undefined && ed.draft !== ed.known && (
    <div className="px-gutter pt-3">
      <Unsaved why={ed.refusal} text={ed.getText} name={`${titleOf(ed.text.slice(startOf(ed.text))) || "Deck"}.md`} next={canEdit} />
    </div>
  );

  if (editing) {
    return (
      <div className="flex h-dvh flex-col text-body">
        {header}
        {unsaved}
        <Toasts connection={connection} canEdit={canEdit} toasts={kept.toasts} onClose={kept.close} />
        {ed.problem && <ErrorLine className="px-gutter pt-2 text-meta">{ed.problem}</ErrorLine>}
        {notice}
        {agentNotice}
        <main className="grid min-h-0 flex-1 grid-rows-[auto_1fr] gap-3 p-gutter md:grid-cols-2 md:grid-rows-1">
          <section aria-label={`Slide ${ed.current + 1}`} className="md:order-2">
            <div className="overflow-hidden rounded-lg border">
              <Slide key={ed.current} text={ed.slides[ed.current] ?? ""} />
            </div>
          </section>
          <textarea
            ref={ed.editor}
            onCompositionStart={ed.onCompositionStart}
            onCompositionEnd={ed.onCompositionEnd}
            aria-label="Deck"
            spellCheck
            value={ed.boxText}
            onChange={ed.onInput}
            onFocus={ed.onFocus}
            onSelect={ed.onSelect}
            placeholder={"# Title\n\nA subtitle\n\n---\n\n## The next slide\n\n- A point\n- Another"}
            className="min-h-48 resize-none rounded-lg border bg-transparent px-3 py-2.5 font-mono text-meta leading-5 outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:order-1"
          />
        </main>
      </div>
    );
  }

  return (
    <div className="text-body">
      {header}
      {unsaved}
      <div className="mx-auto max-w-6xl">
        {notice}
        {agentNotice}
      </div>
      <main className="mx-auto max-w-6xl px-gutter pb-8">
        <Toasts connection={connection} canEdit={canEdit} toasts={kept.toasts} onClose={kept.close} />
        {ed.problem && <ErrorLine className="pt-3 text-meta">{ed.problem}</ErrorLine>}
        {ed.slides.length ? (
          <ol ref={thumbnails} className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-x-4 gap-y-5 py-4">
            {ed.slides.map((slide, i) => (
              <Thumbnail key={i} text={slide} number={i + 1} onOpen={() => setPresenting(i)} />
            ))}
          </ol>
        ) : (
          <div className="py-10 text-center">
            <p>No slides yet.</p>
            <p className="pt-1 text-muted-foreground">Write the deck in Markdown. A line of --- after a blank line starts the next slide.</p>
            {canEdit && (
              <Button variant="secondary" className="mt-4" onClick={() => setEditing(true)}>
                Write the first slide
              </Button>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

/** The page with no deck to show: its bar, and what's said instead. */
function Bare({ children }: { children: ReactNode }) {
  return (
    <div className="text-body">
      <header className="sticky top-0 z-10 flex h-bar items-center border-b bg-background px-gutter">
        <h1 className="text-title"><AppName /></h1>
      </header>
      <main className="mx-auto max-w-3xl px-gutter">{children}</main>
    </div>
  );
}

function Page({ worker, problem, retry }: Opened) {
  if (worker) return <Deck worker={worker} />;
  return (
    <Bare>
      <div className="py-6 text-center text-muted-foreground" role="alert">
        <p>{problem}</p>
        {retry && <Button variant="secondary" className="mt-4" onClick={tryAgain(retry, show)}>Try again</Button>}
      </div>
    </Bare>
  );
}

const root = createRoot(document.getElementById("root")!);
const show = (shown: Opened) => root.render(<Page {...shown} />);

void openAppFile("Slides", "Open a deck from Alto's Home, or make one with New file.").then(show);
