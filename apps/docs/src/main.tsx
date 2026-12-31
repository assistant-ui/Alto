// Docs' page: the file's document, live for everyone on the file. It is drawn with the Base design system's document
// editor (Docs' copy of it): the top bar, the page of blocks and the outline. The document and
// its one command are the file's Statewire host's, over cloudTransport. The editor hands back the
// whole list of blocks after every change; the page sends the file what differs (diff), and Statewire lays the edits
// the file hasn't answered yet over the document it has (optimistic), so typing never waits. Nothing is kept here.
import "./styles.css";
import { alto, type LiveWorker } from "@alto-os/sdk";
import "alto-ui/caret-in-sight";
import { errorText } from "alto-ui/error-text";
import { composing, shortcutKey } from "alto-ui/keys";
import { Toasts } from "alto-ui/kit/toasts";
import { Waiting } from "alto-ui/kit/waiting";
import { carryCaret, gapOf } from "alto-ui/lay-blocks";
import { useCanWrite } from "alto-ui/live";
import { MovedCaret } from "alto-ui/moved-caret";
import { Sending } from "alto-ui/on-page-away";
import { oneLine } from "alto-ui/one-line";
import { keepScroll } from "alto-ui/places";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { useStatewire, type Statewire } from "statewire";
import { cut } from "../../../packages/protocol/src/cut";
import { openAppFile } from "../../shared/open-file";
import { typedName } from "../../shared/typed-name";
import { apply, BLOCKS, diff, MAX, readEdit, type Block, type Edit } from "../shared/doc";
import type { Commands, State } from "../backend/src/host";
import { DocEditor } from "./base/doc-editor";
import { DocOutline, type DocOutlineHeading } from "./base/doc-outline";
import { DocTopBar } from "./base/doc-top-bar";
import { caretIn, wordsIn } from "./base/shared/doc-editable";
import { pasteList } from "./paste-list";


/** This page's edits the file hasn't answered yet, made in the document as the file has it. */
function optimistic(draft: State, command: Statewire.Command<Commands>) {
  if (command.method === "edit") apply(draft, command.params[0]);
}

/** What a document with no blocks shows, so there is a line to type in. It is kept with the first edit. */
const START: Block[] = [{ id: "b0", type: "paragraph", text: "" }];

/** Where the caret is: a block, by its id, how many of its characters come before it, and the words it shows, which these are counted in. */
function caretNow() {
  const block = document.activeElement?.closest<HTMLElement>("[data-doc-block]");
  const at = block && caretIn(block)?.[1];
  return block?.dataset.docBlock && typeof at === "number" ? { id: block.dataset.docBlock, at, words: wordsIn(block) } : undefined;
}
/** Puts it there. */
function putCaret({ id, at }: { id: string; at: number }) {
  const block = document.querySelector<HTMLElement>(`[data-doc-block="${id}"]`);
  block?.focus({ preventScroll: true });
  if (block) window.getSelection()?.collapse(block.firstChild ?? block, at);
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

function Doc({ worker }: { worker: LiveWorker }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, commands, connection } = useStatewire<State | undefined, Commands>({ transport, optimistic });
  const canEdit = useCanWrite(worker);
  const [saving, setSaving] = useState(0);
  const [problem, setProblem] = useState<string>();
  // Every edit goes to the file as it is made. A name being typed in the bar isn't one yet: Alto looks for itself.
  const [sending] = useState(() => new Sending());
  useEffect(() => alto.onRestart(async () => ((await sending.settled()) ? (document.activeElement instanceof HTMLInputElement ? undefined : true) : false)), []);
  /** How many edits the file refused, and the block of the last one, shown again once the editor is drawn anew. */
  const [refused, setRefused] = useState({ times: 0, block: "" });
  const [outline, setOutline] = useState(true);
  const roomy = useWide();
  /** The list just pasted, until the next edit here, and the paragraph under it that has the caret: Undo there takes the list out. */
  const pasted = useRef<{ list: Block[]; under: EventTarget }>(undefined);
  useLayoutEffect(() => (state ? keepScroll(worker.id, document.querySelector(".os-doc-page")!) : undefined), [!state, refused.times]);
  useLayoutEffect(() => {
    if (refused.block) document.querySelector(`[data-doc-block="${refused.block}"]`)?.scrollIntoView({ block: "nearest" });
  }, [refused]);
  const blocks = state?.order.flatMap((id) => state.blocks[id] ?? []) ?? [];
  // Someone else cut the block the caret is in, or their version stands in its place: it goes with the words it was in.
  // Looked at before this draw, with the words on the screen then: after a key of this person's they are the new ones already.
  const caret = state && caretNow();
  const order = useRef<string[]>([]);
  /** Where the block was that somebody took from under the caret: after this one, null at the top. While the caret is where that left it, what is typed goes in a new block there. */
  const gap = useRef<{ after: string | null; id: string; at: number }>(undefined);
  useLayoutEffect(() => {
    const was = order.current;
    order.current = blocks.map((b) => b.id);
    const to = caret && carryCaret(caret, { id: caret.id, type: "paragraph", text: caret.words }, blocks, BLOCKS);
    // Its words went nowhere: near where it was, as with no caret what is typed would be lost.
    if (caret && !to && !order.current.includes(caret.id) && !caretNow()) {
      const i = gapOf(was, caret.id, order.current);
      const next = blocks.slice(i).find((b) => b.text !== undefined);
      const near = next ?? blocks.slice(0, i).findLast((b) => b.text !== undefined);
      if (!near) return;
      const at = { id: near.id, at: next ? 0 : (near.text ?? "").length };
      putCaret(at);
      gap.current = { after: order.current[i - 1] ?? null, ...at };
      return;
    }
    // Not where an edit made here in the same draw has already put it in another block.
    if (to && to.id !== caret.id && (caretNow() ?? caret).id === caret.id) putCaret(to);
  });
  // A document with nothing in it yet starts with the name its file was given, in New say.
  const shown = useRef(state);
  shown.current = state;
  useEffect(() => {
    const blank = () => !!shown.current && !shown.current.title && !shown.current.order.length;
    if (!blank() || !canEdit) return;
    void typedName(worker.id).then((name) => name && blank() && send({ title: cut(oneLine(name), MAX.title) })).catch(() => {});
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
   */
  function send(raw: Edit) {
    let edit: Edit;
    try {
      edit = readEdit(raw, state!);
    } catch (e) {
      setRefused(({ times }) => ({ times: times + 1, block: raw.put?.[0]?.id ?? "" }));
      return setProblem(errorText(e));
    }
    if (!Object.keys(edit).length) return;
    sending
      .add(commands.edit(edit))
      .then(
        () => setProblem(undefined),
        (e: unknown) => setProblem(errorText(e)),
      )
      .finally(() => setSaving(sending.size));
    setSaving(sending.size);
  }

  const visible = blocks.length ? blocks : START;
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
    send({ ...diff(blocks, [...visible.slice(0, index), ...list, ...visible.slice(index)]), ...(!blocks.length && { from: START }) });
    pasted.current = { list, under: target };
    // A long list moves the caret's paragraph out of sight.
    requestAnimationFrame(() => target.scrollIntoView({ block: "nearest" }));
  }
  /** Undo in a block (alto-ui/own-undo) doesn't know the paste: it would take back what was typed before it. What someone else changed stays. */
  function undoPaste(event: React.KeyboardEvent) {
    if (shortcutKey(event) !== "z" || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.target !== pasted.current?.under) return;
    const from = pasted.current.list.filter((b) => JSON.stringify(state!.blocks[b.id]) === JSON.stringify(b));
    pasted.current = undefined;
    if (!from.length) return;
    event.preventDefault();
    send({ remove: from.map((b) => b.id), from });
  }

  /** The first key after somebody took the block away: a block of this person's own, where it was, takes it. Nothing is theirs to delete there. */
  function fillGap(event: React.KeyboardEvent) {
    const { nativeEvent: e } = event;
    if (!gap.current || !canEdit || e.metaKey || e.ctrlKey || e.key === "Shift") return;
    const [{ after, id, at }, now] = [gap.current, caretNow()];
    gap.current = undefined;
    if (now?.id !== id || now.at !== at) return;
    const deletes = e.key === "Backspace" || e.key === "Delete";
    if (deletes) {
      gap.current = { after, id, at };
      event.preventDefault();
      event.stopPropagation();
    }
    if (deletes || (e.key.length !== 1 && !composing(e))) return;
    const own: Block = { id: crypto.randomUUID(), type: "paragraph", text: "" };
    const i = after === null ? 0 : blocks.findIndex((b) => b.id === after) + 1;
    flushSync(() => send(diff(blocks, [...blocks.slice(0, i), own, ...blocks.slice(i)])));
    putCaret({ id: own.id, at: 0 });
  }

  const editor = (
    <DocEditor
      key={refused.times}
      value={visible}
      onChange={(next) => {
        pasted.current = undefined;
        // START has the same id for everyone: two who begin an empty document at once write in one block, each from nothing.
        send({ ...diff(blocks, next), ...(!blocks.length && { from: START }) });
      }}
      title={state.title}
      onTitleChange={(title) => send({ title: oneLine(title), titleFrom: state.title })}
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
    <div className="os-root docs" onPaste={paste} onKeyDownCapture={fillGap} onKeyDown={undoPaste}>
      <Toasts connection={connection} canEdit={canEdit} toasts={[]} onClose={() => {}} />
      <MovedCaret />
      {editor}
    </div>
  );
}

void openAppFile("Docs", "Open a document from Alto's Home, or make one with New file.").then(({ worker, problem }) =>
  createRoot(document.getElementById("root")!).render(
    worker ? (
      <Doc worker={worker} />
    ) : (
      <div className="os-root docs">
        <p className="docs-problem">{problem}</p>
      </div>
    ),
  ),
);
