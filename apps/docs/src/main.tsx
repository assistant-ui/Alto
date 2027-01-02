// Docs' page: the file's document, live for everyone on the file. It is drawn with the Base design system's document
// editor (Docs' copy of it): the top bar, the page of blocks and the outline. The document and
// its one command are the file's Statewire host's, over cloudTransport. The editor hands back the
// whole list of blocks after every change; the page sends the file what differs (diff), and Statewire lays the edits
// the file hasn't answered yet over the document it has (optimistic), so typing never waits. Only what the file hasn't answered is kept here, for a day (useKeepUnsent).
import "./styles.css";
import { alto, type LiveWorker } from "@alto-os/sdk";
import "alto-ui/caret-in-sight";
import { errorText } from "alto-ui/error-text";
import { type Gap, gapAfter, gapIndex, gapKey, gapOf } from "alto-ui/gap";
import { Toasts } from "alto-ui/kit/toasts";
import { Waiting } from "alto-ui/kit/waiting";
import { carryCaret } from "alto-ui/lay-blocks";
import { useCanWrite } from "alto-ui/live";
import { MovedCaret } from "alto-ui/moved-caret";
import { Sending } from "alto-ui/on-page-away";
import { oneLine } from "alto-ui/one-line";
import { carried } from "alto-ui/lay";
import { pageStep, type Take } from "alto-ui/own-undo";
import { keepScroll } from "alto-ui/places";
import { stretch } from "alto-ui/rebase";
import { RefusedWords } from "alto-ui/unsaved";
import { useRefusedWords } from "alto-ui/use-refused-words";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { useStatewire, type Statewire, type StatewireClient } from "statewire";
import { cut } from "../../../packages/protocol/src/cut";
import { isFromBefore, joinTyping, useKeepUnsent } from "../../shared/use-keep-unsent";
import { showApp } from "../../shared/show-app";
import { typedName } from "../../shared/typed-name";
import { apply, BLOCKS, diff, MAX, readEdit, withIds, withIdsOn, type Block, type Edit } from "../shared/doc";
import type { Commands, State } from "../backend/src/host";
import { DocEditor } from "./base/doc-editor";
import { DocOutline, type DocOutlineHeading } from "./base/doc-outline";
import { DocTopBar } from "./base/doc-top-bar";
import { caretIn, wordsIn } from "./base/shared/doc-editable";
import { pasteList } from "./paste-list";
import { sawMove } from "alto-ui/as-seen";
import { foreseeMoves, MoveHistory } from "alto-ui/lay-blocks";
import { fits, placeRestored, stepOf, undoEdit, type Step } from "./undo";

/** This page's edits the file hasn't answered yet, made in the document as the file has it. */
function optimistic(draft: State, command: Statewire.Command<Commands>, sent: StatewireClient.OptimisticContext) {
  if (!isFromBefore(sent) && command.method === "edit") foreseeMoves(draft, command.params[0], () => apply(draft, command.params[0]));
}

/** What a document with no blocks shows, so there is a line to type in. It is kept with the first edit. */
const START: Block[] = [{ id: "b0", type: "paragraph", text: "" }];

/** Where a caret is: a block, by its id, how many of its characters come before it, and the words these are counted in. */
type Caret = { id: string; at: number; words: string };
function caretNow(): Caret | undefined {
  const block = document.activeElement?.closest<HTMLElement>("[data-doc-block]");
  const at = block && caretIn(block)?.[1];
  return block?.dataset.docBlock && typeof at === "number" ? { id: block.dataset.docBlock, at, words: wordsIn(block) } : undefined;
}
/** Puts it there: between the same words, where somebody has changed others since. */
function putCaret({ id, at, words }: Caret) {
  const block = document.querySelector<HTMLElement>(`[data-doc-block="${id}"]`);
  if (!block) return;
  block.focus({ preventScroll: true });
  const node = block.firstChild ?? block;
  window.getSelection()?.collapse(node, Math.min(carried(words, wordsIn(block), at), node.textContent!.length));
}

const LEVELS = { h1: 1, h2: 2, h3: 3 } as const;

/** Wide enough for the outline beside the page. */
const wide = window.matchMedia("(min-width: 960px)");
const useWide = () =>
  useSyncExternalStore(
    (changed) => {
      wide.addEventListener("change", changed);
      return () => wide.removeEventListener("change", changed);
    },
    () => wide.matches,
  );

/** The words `edit` writes, by block. */
const writtenIn = ({ put = [], title }: Edit): Record<string, string> => ({
  ...Object.fromEntries(put.map((block) => [block.id, block.rows?.map((row) => row.join("\t")).join("\n") ?? block.text ?? ""])),
  ...(title !== undefined && { $title: title }),
});

function Doc({ worker }: { worker: LiveWorker }) {
  const kept = useKeepUnsent<Commands>(worker, ({ params: [edit] }, answer) => (answer ? answer.skipped : writtenIn(edit)), joinTyping);
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state: said, getState, commands, connection } = useStatewire<State | undefined, Commands>({ transport, optimistic, ...kept.keeps });
  const [moves] = useState(() => new MoveHistory());
  const [tables] = useState(() => new Map<string, Block>());
  const state = said && withIdsOn(said, tables);
  const current = () => {
    const now = getState();
    return now === said ? state : now && withIdsOn(now, tables);
  };
  const canEdit = useCanWrite(worker);
  const [saving, setSaving] = useState(0);
  const [problem, setProblem] = useState<string>();
  // Every edit goes to the file as it is made. A name being typed in the bar isn't one yet: Alto looks for itself.
  const words = useRefusedWords();
  const [sending] = useState(() => new Sending());
  useEffect(() => alto.onRestart(async () => (!words.refused && (await sending.settled()) ? (document.activeElement instanceof HTMLInputElement ? undefined : true) : false)), [words.refused]);
  /** How many edits the file refused, and the block of the last one, shown again once the editor is drawn anew. */
  const [refused, setRefused] = useState({ times: 0, block: "" });
  const [outline, setOutline] = useState(true);
  const roomy = useWide();
  useLayoutEffect(() => (state ? keepScroll(worker.id, document.querySelector(".os-doc-page")!) : undefined), [!state, refused.times]);
  useLayoutEffect(() => {
    if (refused.block) document.querySelector(`[data-doc-block="${refused.block}"]`)?.scrollIntoView({ block: "nearest" });
  }, [refused]);
  const blocks = state?.order.flatMap((id) => state.blocks[id] ?? []) ?? [];
  const visible = blocks.length ? blocks : START;
  // Someone else cut the block the caret is in, or their version stands in its place: it goes with the words it was in.
  // Looked at before this draw, with the words on the screen then: after a key of this person's they are the new ones already.
  const caret = state && caretNow();
  /** The table the keyboard is in. */
  const table = document.activeElement?.closest<HTMLElement>("[data-doc-table]")?.dataset.docTable;
  const order = useRef<string[]>([]);
  const page = useRef<HTMLDivElement>(null);
  /** The place of a block that somebody took from under the caret (alto-ui/gap), and where the caret is meanwhile; with no words left to put it in, the page itself has the keyboard. */
  const gap = useRef<Gap & { id?: string; at?: number }>(undefined);
  const isAtGap = (at: ReturnType<typeof caretNow>) => !!gap.current && at?.id === gap.current.id && at?.at === gap.current.at && (!!at || document.activeElement === page.current);
  const wasAtGap = isAtGap(caret || undefined);
  // Forget the gap as soon as the caret leaves it.
  useEffect(() => {
    function moved() {
      if (gap.current && !isAtGap(caretNow())) gap.current = undefined;
    }
    document.addEventListener("selectionchange", moved);
    return () => document.removeEventListener("selectionchange", moved);
  }, []);
  useLayoutEffect(() => {
    const was = order.current;
    const now = (order.current = blocks.map((b) => b.id));
    const to = caret && carryCaret(caret, { id: caret.id, type: "paragraph", text: caret.words }, blocks, BLOCKS);
    const at = caretNow();
    // Its words went nowhere: near where it was, as with no caret what is typed would be lost.
    const held = to ? undefined : (caret?.id ?? table);
    const lost = !!held && !now.includes(held) && !at;
    const place = wasAtGap ? gapAfter(gap.current!, was, now) : lost ? gapOf(was, held, now) : undefined;
    gap.current = place && { ...place, id: at?.id, at: at?.at };
    if (place && !at) {
      const i = gapIndex(place, now);
      const next = visible.slice(i).find((b) => b.text !== undefined);
      const near = next ?? visible.slice(0, i).findLast((b) => b.text !== undefined);
      if (near) putCaret({ id: near.id, at: next ? 0 : (near.text ?? "").length, words: near.text ?? "" });
      else page.current?.focus({ preventScroll: true });
      const { id, at } = caretNow() ?? {};
      gap.current = { ...place, id, at };
      return;
    }
    // Not where an edit made here in the same draw has already put it in another block.
    if (to && to.id !== caret.id && (at ?? caret).id === caret.id) putCaret({ ...to, words: blocks.find((b) => b.id === to.id)?.text ?? "" });
  });
  /** Makes an edit that takes one of this page's back, or does it again, and answers what does the opposite. None: somebody else's change since stays. `to`: where the caret goes. `before`: the order that an edit made here goes back to. */
  const takeBack = useEffectEvent((made: Step | Edit, text?: string, to?: Caret, before: string[] = []): ReturnType<Take> => {
    const state = current();
    if (!state || !canEdit) return false;
    const blocks = state.order.flatMap((id) => state.blocks[id] ?? []);
    const edit = "from" in made ? fits(made, state) && placeRestored(made, before, state) : undoEdit(made as Step, state, text, moves);
    if (!edit) return;
    const at = caretNow();
    const gone = at && edit.remove?.includes(at.id) ? at : undefined;
    flushSync(() => send(edit));
    const now = current()!;
    // A block split again is joined by the same rule as the first time, and a table goes back by its own.
    const own = "move" in made ? { ...made, before: state.order } : stepOf(blocks, edit, moves);
    const back = (own && ("move" in own || "table" in own || (text !== undefined && !edit.remove?.length)) && own) || diff(now.order.flatMap((id) => now.blocks[id] ?? []), blocks);
    // A divider or a table came or went: what is typed next goes in the line that was it, or in the one after it.
    const [put] = edit.put ?? [];
    if (put && state.blocks[put.id] && (state.blocks[put.id]!.text === undefined) !== (now.blocks[put.id]?.text === undefined)) {
      const next = now.order.slice(now.order.indexOf(put.id)).find((id) => now.blocks[id]?.text !== undefined);
      gap.current = undefined;
      if (next) putCaret({ id: next, at: 0, words: "" });
    } else if (gone) {
      // The words go back to the original line even if another line now stands between the halves.
      const line = state.blocks["split" in made ? made.split.id : state.order[state.order.indexOf(gone.id) - 1]!];
      const words = (line && now.blocks[line.id]?.text) ?? "";
      to = line?.text === undefined ? undefined : { id: line.id, at: stretch(line.text, words).from, words };
    }
    if (to) {
      gap.current = undefined;
      putCaret(to);
    }
    return (text) => takeBack(back, text, gone, state.order);
  });
  // A document with nothing in it yet starts with the name its file was given, in New say.
  useEffect(() => {
    const blank = () => {
      const doc = getState();
      return doc && !doc.title && !doc.order.length;
    };
    if (!blank() || !canEdit) return;
    void typedName(worker.id).then((name) => name && blank() && send({ title: cut(oneLine(name), MAX.title), titleFrom: "" })).catch(() => {});
    // Only as the page opens: a title taken out later stays out.
  }, [!state]);
  if (!state)
    return (
      <div className="os-root docs">
        <Waiting worker={worker} connection={connection} what="document" />
      </div>
    );

  const headings = blocks.flatMap((b): DocOutlineHeading[] => (b.type in LEVELS && b.text?.trim() ? [{ id: b.id, text: b.text, level: LEVELS[b.type as keyof typeof LEVELS] }] : []));

  /**
   * Sends the file an edit. One it would refuse (a block too long) is never made here, and says why. What was typed or
   * pasted stays on the page until a block's text changes, so the editor is drawn again from the file's blocks.
   * `step`: what Undo takes back of it, among what was typed.
   */
  function send(raw: Edit, step?: Step) {
    let edit: Edit;
    try {
      edit = readEdit(raw, current() ?? state!);
    } catch (e) {
      setRefused(({ times }) => ({ times: times + 1, block: raw.put?.[0]?.id ?? "" }));
      return setProblem(errorText(e));
    }
    if (!Object.keys(edit).length) return;
    const split = step && "split" in step ? step.split : undefined;
    if (step) pageStep((text) => takeBack(step, text), split && document.querySelector<HTMLElement>(`[data-doc-block="${split.id}"]`), split?.text);
    sending
      .add(commands.edit(edit))
      .then(
        ({ skipped }) => setProblem(skipped ? "Someone changed the same part of the document, so their change stays." : undefined),
        (e: unknown) => {
          words.add(e, writtenIn(edit));
          setProblem(errorText(e));
        },
      )
      .finally(() => setSaving(sending.size));
    setSaving(sending.size);
  }

  function paste(event: React.ClipboardEvent) {
    const target = event.target;
    if (!canEdit || event.defaultPrevented || !(target instanceof HTMLParagraphElement) || target.textContent) return;
    const selection = window.getSelection();
    if (!selection?.isCollapsed || !target.contains(selection.anchorNode)) return;
    const index = visible.findIndex((b) => b.id === target.dataset.docBlock && b.type === "paragraph" && !b.text);
    if (index < 0) return;
    const list = pasteList(event.clipboardData.getData("text/plain"), visible[index - 1]?.type);
    if (!list || visible.length + list.length > MAX.blocks) return;
    event.preventDefault();
    // Leave the paragraph under the caret. A concurrent edit to it should survive the paste.
    send({ ...diff(blocks, [...visible.slice(0, index), ...list, ...visible.slice(index)]), ...(!blocks.length && { from: START }) }, { list });
    // A long list moves the caret's paragraph out of sight.
    requestAnimationFrame(() => target.scrollIntoView({ block: "nearest" }));
  }

  /** The first words that come in after somebody took the block away: a block of this person's own takes them, where it was. */
  function fillGap(event: React.KeyboardEvent | React.ClipboardEvent) {
    const does = gapKey(event.nativeEvent);
    if (!does || !canEdit || !isAtGap(caretNow())) return;
    if (does === "nothing") {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const i = gapIndex(gap.current!, order.current);
    gap.current = undefined;
    const own: Block = { id: crypto.randomUUID(), type: "paragraph", text: "" };
    flushSync(() => send(diff(blocks, [...blocks.slice(0, i), own, ...blocks.slice(i)])));
    putCaret({ id: own.id, at: 0, words: "" });
  }

  const editor = (
    <DocEditor
      key={refused.times}
      value={visible}
      onChange={(made, moving) => {
        // A table made here has its ids from the start.
        const next = made.map(withIds);
        const edit = diff(blocks, next, moving);
        if (moving && edit.place?.[0]) edit.place[0] = { id: moving, after: edit.place[0].after, move: edit.place[0].move, ...sawMove(current()?.blocks[moving]) };
        // START has the same id for everyone: two who begin an empty document at once write in one block, each from nothing.
        // An empty document's line is on screen and not in the file yet: Undo is told what changed on screen.
        send({ ...edit, ...(!blocks.length && { from: START }) }, stepOf(visible, blocks.length ? edit : diff(visible, next), moves));
      }}
      title={state.title}
      onTitleChange={(title) => send({ title: oneLine(title), titleFrom: getState()?.title ?? state.title })}
      readOnly={!canEdit}
      header={
        <DocTopBar
          title={state.title}
          onRename={canEdit ? (title, titleFrom) => send({ title: oneLine(title), titleFrom }) : undefined}
          status={problem ?? (!canEdit ? "View only" : saving ? "Saving" : "Saved")}
          outlineOpen={outline}
          onOutlineOpenChange={roomy && headings.length ? setOutline : undefined}
          onShare={() => void alto.share(worker.id).catch((e: unknown) => setProblem(errorText(e)))}
        />
      }
      aside={
        roomy && outline && headings.length ? (
          <div className="docs-outline">
            <DocOutline headings={headings} onSelect={(id) => document.querySelector(`[data-doc-block="${id}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" })} />
          </div>
        ) : undefined
      }
    />
  );
  return (
    <div ref={page} tabIndex={-1} className="os-root docs" onPasteCapture={fillGap} onPaste={paste} onKeyDownCapture={fillGap}>
      <Toasts connection={connection} canEdit={canEdit} toasts={kept.toasts} onClose={kept.close} />
      <MovedCaret />
      {editor}
      <RefusedWords words={words} name="Docs text.txt" />
    </div>
  );
}

showApp(
  "Docs",
  "Open a document from Alto's Home, or make one with New file.",
  (worker) => <Doc worker={worker} />,
  (why) => (
    <div className="os-root docs">
      <div className="docs-problem" role="alert">{why}</div>
    </div>
  ),
);
