// Images' page: the file's one picture on its ground, everything done to it over the original, and the tools for that at
// its foot. What was done comes from the file's Statewire host, so it shows for everyone at once, an agent's too; each
// page paints the picture from it. Drawn with the kit (alto-ui/kit, .claude/skills/alto-app/design.md), with Alto's
// eyes in the corner (assistant.ts).
import "./styles.css";
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { AltoEyes, useAltoReady } from "alto-ui/alto-eyes";
import { onRestart } from "alto-ui/restart";
import { CommentSaves } from "alto-ui/lay";
import { useWordNotes } from "alto-ui/removed-words";
import { errorText } from "alto-ui/error-text";
import { FileBar } from "alto-ui/file-bar";
import { shownInside, useHere, useProfiles } from "alto-ui/here";
import { IconButton, kept, ShimmerText, Skeleton, SkeletonReveal, Toasts, Waiting } from "alto-ui/kit";
import { useCanWrite } from "alto-ui/live";
import { PART } from "alto-ui/original";
import { templateOnCard } from "alto-ui/templates";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { StatewireSendError, useStatewire } from "statewire";
import { showApp } from "../../shared/show-app";
import type { Commands, State } from "../backend/src/host";
import { drawnAs } from "../shared/agent";
import { at, carried, markKept, measure, PLAIN, scaleOf, type Look, type Mark, type MarkEdit, type Size, type Stroke, type Thread } from "../shared/picture";
import { Arriving, Empty, useArrive, type Note } from "./arrive";
import { offerPicture, type Desk } from "./assistant";
import { ImageBar } from "./bar";
import { NewComment, Part, Pins } from "./comments";
import { Crop } from "./crop";
import { useHistory, type Went } from "./history";
import { markEditing, stagePress, useShortcuts, useTools } from "./interact";
import { shapeOf } from "./make";
import { modelFor, useWords } from "./maker";
import { Marks, unitOf, Writing } from "./marks";
import { Picture, usePainted } from "./picture";
import { glance } from "./render";
import { Stage, useStage } from "./stage";
import { TemplateArt, templateNamed } from "./templates";
import { ToolDock } from "./tool-dock";
import { editsOf, optimistic } from "./wire";

// Inside another page (a widget on Home, a card in Library) it is the picture alone (:root[data-shown]).
alto.onSelection(() => document.documentElement.setAttribute("data-shown", ""));

const NOTHING = { strokes: [] as Stroke[], marks: [] as Mark[], threads: [] as Thread[] };

function Images({ worker }: { worker: LiveWorker }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const self = useRef("");
  const [shows] = useState(() => optimistic(() => self.current));
  const { state, getState, commands, connection, outbox, setContext } = useStatewire<State | undefined, Commands>({ transport, optimistic: shows });
  const canEdit = useCanWrite(worker);
  const people = useHere(worker, state?.here, setContext);
  const me = people.find((person) => person.me)?.id;
  self.current = me ?? "";
  const picture = state?.picture;
  const { strokes, marks, threads } = state ?? NOTHING;
  const names = useProfiles(worker, [...threads.flatMap((thread) => thread.notes.map((note) => note.by.user)), me ?? ""]);

  const edits = useWordNotes();
  const [saves] = useState(() => new CommentSaves());
  useEffect(() => saves.online(connection.status === "connected"), [saves, connection.status]);
  const [toasts, setToasts] = useState<(Note & { id: number })[]>([]);
  const say = (note: Note) => {
    const id = Date.now() + Math.random();
    const close = () => setToasts((all) => all.filter((one) => one.id !== id));
    setToasts((all) => [...all.filter((one) => one.holds || one.text !== note.text), { id, ...note }]);
    if (!note.stays && !note.holds && !note.good) setTimeout(close, note.problem ? 8000 : 5000);
    return close;
  };
  const held = toasts.some((one) => one.holds);
  useEffect(() => onRestart(() => (held || saves.busy ? false : undefined)), [held]);
  // Their no to a question of Alto's is no problem.
  const problem = (e: unknown, stays?: boolean) => void (e instanceof CloudError && e.code === "cancelled" ? 0 : say({ text: errorText(e), problem: true, stays }));
  /** Whether it worked. If not, the page says why. */
  const run = (work: () => Promise<unknown>): Promise<boolean> =>
    work().then(
      () => true,
      (e) => (problem(e), false),
    );
  /** A comment's words, there to copy where it didn't go: its field is empty by then. */
  const keepWords = (sent: Promise<unknown>, words: string) => void sent.catch((e: unknown) => edits.say({ text: errorText(e), problem: true }, words));
  /** The file itself said no (a StatewireReject), which it would say again. */
  const refused = (e: unknown) => e instanceof StatewireSendError && e.failure.fate === "rejected";
  const went = (work: () => Promise<unknown>): Promise<Went> =>
    work().then(
      () => "taken",
      (e) => (problem(e), refused(e) ? "refused" : "unsent"),
    );
  const offer = useRef<ReturnType<typeof offerPicture>>(undefined);
  const steps = useHistory(went, () => say({ text: "Someone has changed that since", detail: "It stays as they left it." }));
  /** The same, where the assistant hears that the person went a step back or forth. */
  const told = (go?: () => void) => go && (() => (go(), offer.current?.undid()));
  const history = { ...steps, undo: told(steps.undo), redo: told(steps.redo) };
  const tools = useTools(picture?.id, state?.look.cut, history.clear);
  /** The thread whose popup is open. */
  const [reading, setReading] = useState<string>();
  const { tool, draft, pen, brush, picked, live, stroke, writing, place, part, showing, pins, own, leave } = tools;

  // The picture

  const mine = useRef<{ id: string; file: File }>(undefined);
  const look = useMemo((): Look => ({ ...(state?.look ?? PLAIN), ...draft }), [state?.look, draft]);
  const { shown, whole, working, slow, why, share, reopen } = usePainted(worker, picture, mine, strokes, look.cut, problem);
  const { size, matrix } = useMemo(() => measure(look, picture ? { w: picture.w, h: picture.h } : { w: 4, h: 3 }), [look, picture?.w, picture?.h]);
  const stage = useStage(picture ? size : undefined, tool === "make");
  const { frame, zoom, room } = stage;
  const unit = unitOf(size, matrix);
  // Words being written when another picture is shown go on that one, in the same place: in the text they were where it is there too, else as a new one.
  const last = useRef<{ id: string; look: Look; full: Size }>(undefined);
  useLayoutEffect(() => {
    if (!picture) return;
    const was = last.current;
    last.current = { id: picture.id, look, full: { w: picture.w, h: picture.h } };
    if (!was || was.id === picture.id) return;
    const from = picture.source?.id === was.id ? picture.source.look : was.look;
    const says = (one: Mark) => JSON.stringify(markKept({ ...one, id: "" }));
    tools.setWriting((one) => {
      const now = one && carried(from, was.full, picture, look).mark(one);
      return now && { ...now, id: marks.find((there) => says(there) === says(now))?.id ?? crypto.randomUUID() };
    });
  });
  const clear = (!!look.cut || strokes.some(({ kind }) => kind === "erase")) && !look.behind;

  // What is kept, each a step to go back

  const wire = { getState, commands };
  const { changeLook, paint, unpaint, mark, changeMark, unmark, toOriginal, show, swapped } = editsOf(wire, history);
  const done = () => {
    if (draft) void run(() => changeLook(draft));
    leave();
  };
  const removePicked = () => {
    if (!picked) return;
    void run(() => unmark([picked]));
    tools.setPicked(undefined);
  };

  // A picture put here

  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const words = useWords(worker.id);
  const { sending, making, busy, start, setStart, ask, wanted, take } = useArrive({
    worker,
    state,
    picture,
    shown,
    whole,
    why,
    look,
    size,
    clear,
    canEdit,
    mine,
    own,
    wire,
    swapped: (before, after) => swapped(own, before, after),
    onMade: words.onMade,
    say,
    problem,
  });

  // Pointer actions, selected mark editing, and keyboard shortcuts

  const handy = canEdit && !!shown && (tool === "markup" || tool === "erase" || tool === "comment");
  const onChange = (one: Mark, to: MarkEdit) => void run(() => changeMark(one, to));
  const press = (from: Parameters<typeof stagePress>[1]) =>
    stagePress({ tools, marks, matrix, size, frame, unit, onPaint: (one) => void run(() => paint(one)), onMark: (one) => void run(() => mark([one])), onChange }, from);
  const { chosen, wrote, recolor, resize, sizeNow } = markEditing(tools, marks, unit, onChange, (id) => void run(() => unmark([id])));
  useShortcuts({ tools, canEdit, hasPicture: !!picture, busy, history, zoom, done, removePicked });

  // For who can't open the page: agents see what it draws

  const now = useMemo(() => (state?.picture ? drawnAs(state.picture.id, state.look, state.strokes, state.marks) : ""), [state?.picture?.id, state?.look, state?.strokes, state?.marks]);
  const waits = strokes.filter(({ id }) => shown && !shown.strokes.some((one) => one.id === id));
  const still = !!shown && shown.painted.key !== "original" && !working && !draft && !waits.length && !outbox.entries.length;
  useEffect(() => {
    if (!still || !canEdit || !now || state?.drawn === now || shownInside()) return;
    // A moment later, and not all pages at once: one is enough.
    const timer = setTimeout(async () => {
      const data = await glance(shown!.painted, look, shown!.full, marks);
      await commands.drawn(now, data.slice(data.indexOf(",") + 1));
    }, 1200 + Math.random() * 1500);
    return () => clearTimeout(timer);
  }, [still, canEdit, now, state?.drawn]);

  const desk = useRef<Desk>(undefined);
  desk.current = {
    picture: picture && state ? { id: picture.id, name: picture.name, look: state.look, full: { w: picture.w, h: picture.h }, strokes, marks, threads } : undefined,
    look: shown && ((most) => glance(shown.painted, look, shown.full, marks, most)),
    still,
    me,
    does: canEdit ? { edit: changeLook, paint, unpaint, mark, unmark, make: (words, change, shape) => ask({ words, change, ...(shape && { shape: shapeOf(shape) }) }), maker: (change) => modelFor(change).name, stop: making?.stop, comment: (where, text) => commands.comment(where, crypto.randomUUID(), text, true, wire.getState()!.picture!.id) } : undefined,
  };
  const ready = useAltoReady();
  const known = !!state;
  useEffect(() => {
    if (!known || !ready) return;
    const one = (offer.current = offerPicture(() => desk.current!, canEdit));
    return () => ((offer.current = undefined), one.stop());
  }, [known, ready, canEdit]);

  // What was written to a thread or a note that was deleted goes with it, and all of a version that is gone. Another version's threads aren't known here.
  useEffect(() => {
    for (const id of state ? kept.keys() : []) {
      const [of, thread, note] = id.split(" ");
      if (of === picture?.id ? thread && !threads.some((one) => one.id === thread && (!note || one.notes.some((was) => was.id === note))) : !state!.versions.some((one) => one.id === of)) kept.delete(id);
    }
  }, [threads, state?.versions]);

  const touched = !!state && (JSON.stringify(state.look) !== JSON.stringify(PLAIN) || strokes.length > 0 || marks.length > 0);
  const open = threads.filter((one) => !one.resolved);
  const settled = tool === "comment" && showing === "resolved";
  // The open one stays when somebody else resolves it, or opens it again: a reply may be half written in it.
  const pinned = tool === "comment" || (!tool && pins) ? threads.filter((one) => one.resolved === settled || one.id === reading) : [];
  const drawn = live && marks.some(({ id }) => id === live.id) ? marks.map((one) => (one.id === live.id ? live : one)) : marks;
  const cropping = tool === "crop" && !!shown;
  const beside = place && frame && at(matrix, place.x + (place.w ?? 0), place.y);

  return (
    <div
      className="page"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = canEdit && !busy ? "copy" : "none";
        setOver(canEdit && !busy);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        // The prompt box of an empty file took it already.
        const taken = e.defaultPrevented;
        e.preventDefault();
        setOver(false);
        if (!taken) take(e.dataTransfer.files);
      }}
    >
      {!state && connection.degraded ? (
        <Waiting connection={connection} worker={worker} what="picture" />
      ) : !state ? (
        <div className="opening">
          <Skeleton width="min(560px, 100%)" height="min(420px, 100%)" radius={16} />
        </div>
      ) : !picture ? (
        <Empty words={words} canEdit={canEdit} busy={busy} onMake={(ask) => void wanted(ask)} onFiles={(files) => (files ? take(files) : picker.current?.click())} start={start} onStart={setStart} />
      ) : why ? (
        <div className="alone" role="alert">
          <p>{why}</p>
          <button type="button" className="outline-btn" onClick={reopen}>
            Try again
          </button>
        </div>
      ) : (
        <main className="desk" hidden={cropping} data-changing={making?.change || undefined}>
          <Stage
            stage={stage}
            matrix={matrix}
            press={handy ? press : undefined}
            cursor={tool === "erase" ? brush.size * unit * scaleOf(matrix) * (frame?.scale ?? 1) : pen.hand === "text" && tool === "markup" ? "text" : pen.hand === "select" && tool === "markup" ? "default" : "crosshair"}
            over={place && beside && room && frame && <NewComment picture={picture.id} x={frame.left + beside[0] * frame.scale} y={frame.top + beside[1] * frame.scale} room={room} me={(me && names[me]) || {}} readOnly={!canEdit} onSend={(text) => (tools.setPlace(undefined), keepWords(commands.comment(place, crypto.randomUUID(), text, false, picture.id), text))} onCancel={() => tools.setPlace(undefined)} />}
          >
            <SkeletonReveal loading={!shown} skeleton={<Skeleton width="100%" height="100%" radius={16} />}>
              {shown && frame && <Picture shown={shown} look={look} size={size} scale={frame.scale} label={picture.name} />}
            </SkeletonReveal>
            {!shown && share > 0 && picture.size > PART * 4 && <progress className="sr-only" value={share} aria-label={`Opening ${picture.name}`} />}
            {shown && frame && (
              <>
                <Marks marks={drawn} live={live && drawn === marks ? live : undefined} brush={[...waits.map((one) => ({ ...one, waits: true })), ...(stroke ? [stroke] : [])]} matrix={matrix} size={size} scale={frame.scale} picks={tool === "markup" && (pen.hand === "select" || pen.hand === "text")} picked={picked} hidden={writing?.id} />
                {part && <Part place={part} matrix={matrix} size={size} drawn />}
                {place && <Part place={place} matrix={matrix} size={size} drawn />}
                <Pins
                  picture={picture.id}
                  threads={pinned}
                  onOpen={(id, to) => setReading((now) => (to ? id : now === id ? undefined : now))}
                  matrix={matrix}
                  size={size}
                  names={names}
                  me={me}
                  talk={
                    canEdit
                      ? {
                          reply: (thread, text) => keepWords(commands.reply(thread, crypto.randomUUID(), text), text),
                          resolve: (thread, resolved) => void run(() => commands.resolve(thread, resolved)),
                          react: (thread, note, emoji, on) => void run(() => commands.react(thread, note, emoji, on)),
                          edit: (thread, edit) => keepWords(saves.save(edit, (next) => commands.edit(thread, next), `${thread} ${edit.id}`), edit.text),
                          drop: (thread, note, saw) => void run(() => commands.drop(thread, note, saw)),
                        }
                      : undefined
                  }
                />
              </>
            )}
            {/* Out of what waits for a picture to open: another one may be put here meanwhile, and the words stay in hand. */}
            {writing && frame && <Writing mark={writing} matrix={matrix} scale={frame.scale} onDone={(text) => wrote(writing, text)} />}
          </Stage>
          {making?.change && (
            <div className="pill is-words changing" role="status">
              <span>
                <ShimmerText>Changing the picture</ShimmerText>
              </span>
              {!(sending && !sending.stop) && <IconButton icon="close" label="Cancel" onClick={making.stop} />}
            </div>
          )}
          {canEdit && shown && (
            <ToolDock
              tools={tools}
              words={words}
              shown={shown}
              look={look}
              savedCut={state.look.cut}
              size={size}
              chosen={chosen}
              sizeNow={sizeNow}
              openCount={open.length}
              totalThreads={threads.length}
              hasStrokes={strokes.length > 0}
              working={working}
              slow={slow}
              busy={busy}
              onColor={recolor}
              onSize={resize}
              onRemove={removePicked}
              onKeepBackground={() => (leave(), void run(() => changeLook({ cut: null, behind: null })))}
              onMake={(ask) => void wanted(ask)}
              onDone={done}
            />
          )}
        </main>
      )}
      {cropping && <Crop shown={shown} look={state!.look} onProblem={problem} onCancel={leave} onDone={(change) => (leave(), void run(() => changeLook(change)))} />}
      <Arriving sending={sending} making={making} />
      {over && <div className="drop" aria-hidden />}
      <ImageBar
        worker={worker}
        state={state}
        picture={picture}
        shown={shown}
        whole={whole}
        look={look}
        size={size}
        marks={marks}
        clear={clear}
        canEdit={canEdit}
        busy={busy}
        touched={touched}
        cropping={cropping}
        people={people}
        history={history}
        zoom={zoom}
        pins={pins}
        onPins={tools.setPins}
        onReplace={() => picker.current?.click()}
        onOriginal={() => (leave(), void run(toOriginal))}
        onVersion={(id) => (leave(), void run(() => show(own, id)))}
        onForget={(saw) => void run(async () => (await commands.forget(saw), history.clear()))}
        run={run}
        say={say}
      />
      {state && !cropping && <AltoEyes />}
      <input
        ref={picker}
        type="file"
        accept="image/*,.heic,.heif,.avif,.svg"
        hidden
        onChange={(e) => {
          take([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
      <Toasts connection={connection} canEdit={canEdit} toasts={[...edits.toasts, ...toasts]} onClose={(id) => (edits.close(id), setToasts((all) => all.filter((one) => one.id !== id)))} />
    </div>
  );
}

// On a card of the start page, the template alone; else the file Alto opened the app on, or one the person picks.
void templateOnCard(templateNamed).then((template) => {
  if (!template)
    return showApp(
      "Images",
      "Open an Images file from Alto's Home.",
      (worker) => <Images worker={worker} />,
      (why) => (
        <>
          <FileBar />
          <div className="alone" role="alert">{why}</div>
        </>
      ),
    );
  createRoot(document.getElementById("root")!).render(
    <div className="on-card" style={{ background: template.tint }}>
      <TemplateArt template={template} />
    </div>,
  );
});
