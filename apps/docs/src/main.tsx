// Docs' page: the file's document, live for everyone on the file. It is drawn with the Base design system's document
// editor (src/base, Docs' copy of it: ../base.mjs): the top bar, the page of blocks and the outline. The document and
// its one command are the file's Statewire host's (backend/src/host.ts), over cloudTransport. The editor hands back the
// whole list of blocks after every change; the page sends the file what differs (diff), and Statewire lays the edits
// the file hasn't answered yet over the document it has (optimistic), so typing never waits. Nothing is kept here.
import "./styles.css";
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire, type Statewire } from "statewire";
import { apply, diff, readEdit, type Block, type Edit } from "../backend/src/doc";
import type { Commands, State } from "../backend/src/host";
import { DocEditor } from "./base/DocEditor";
import { DocOutline, type DocOutlineHeading } from "./base/DocOutline";
import { DocTopBar } from "./base/DocTopBar";
import { pasteList } from "./paste-list";

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));

/** This page's edits the file hasn't answered yet, made in the document as the file has it. */
function optimistic(draft: State, command: Statewire.Command<Commands>) {
  if (command.method === "edit") apply(draft, command.params[0]);
}

/** What a document with no blocks shows, so there is a line to type in. It is kept with the first edit. */
const START: Block[] = [{ id: "b0", type: "paragraph", text: "" }];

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
  const { state, commands } = useStatewire<State | undefined, Commands>({ transport, optimistic });
  const canEdit = worker.roles.includes("owner") || worker.roles.includes("editor");
  const [saving, setSaving] = useState(0);
  const [problem, setProblem] = useState<string>();
  // Every edit goes to the file as it is made. A name being typed in the bar isn't one yet: Alto looks for itself.
  const unsent = useRef(0);
  useEffect(() => alto.onRestart(() => (unsent.current ? false : document.activeElement instanceof HTMLInputElement ? undefined : true)), []);
  /** How many edits the file refused, and the block of the last one, shown again once the editor is drawn anew. */
  const [refused, setRefused] = useState({ times: 0, block: "" });
  const [outline, setOutline] = useState(true);
  const roomy = useWide();
  /** The list just pasted, until the next edit here, and the paragraph under it that has the caret: Undo there takes the list out. */
  const pasted = useRef<{ list: Block[]; under: EventTarget }>(undefined);
  useLayoutEffect(() => {
    if (refused.block) document.querySelector(`[data-doc-block="${refused.block}"]`)?.scrollIntoView({ block: "nearest" });
  }, [refused]);
  if (!state) return null;

  const blocks = state.order.flatMap((id) => state.blocks[id] ?? []);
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
    setSaving(++unsent.current);
    commands
      .edit(edit)
      .then(
        () => setProblem(undefined),
        (e: unknown) => setProblem(errorText(e)),
      )
      .finally(() => setSaving(--unsent.current));
  }

  const visible = blocks.length ? blocks : START;
  function paste(event: React.ClipboardEvent) {
    const target = event.target;
    if (!canEdit || event.defaultPrevented || !(target instanceof HTMLParagraphElement) || target.textContent) return;
    const selection = window.getSelection();
    if (!selection?.isCollapsed || !target.contains(selection.anchorNode)) return;
    const index = visible.findIndex((b) => b.id === target.dataset.docBlock && b.type === "paragraph" && !b.text);
    if (index < 0) return;
    const list = pasteList(event.clipboardData.getData("text/plain"));
    if (!list) return;
    event.preventDefault();
    // Leave the paragraph under the caret. A concurrent edit to it should survive the paste.
    send(diff(blocks, [...visible.slice(0, index), ...list, ...visible.slice(index)]));
    pasted.current = { list, under: target };
    // A long list moves the caret's paragraph out of sight.
    requestAnimationFrame(() => target.scrollIntoView({ block: "nearest" }));
  }
  /** The browser's own Undo doesn't know the paste: it would take back what was typed before it. What someone else changed stays. */
  function undoPaste(event: React.KeyboardEvent) {
    if (event.key.toLowerCase() !== "z" || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.target !== pasted.current?.under) return;
    const remove = pasted.current.list.filter((b) => JSON.stringify(state!.blocks[b.id]) === JSON.stringify(b)).map((b) => b.id);
    pasted.current = undefined;
    if (!remove.length) return;
    event.preventDefault();
    send({ remove });
  }

  const editor = (
    <DocEditor
      key={refused.times}
      value={visible}
      onChange={(next) => {
        pasted.current = undefined;
        send(diff(blocks, next));
      }}
      title={state.title}
      onTitleChange={(title) => send({ title })}
      readOnly={!canEdit}
      header={
        <DocTopBar
          title={state.title}
          onRename={canEdit ? (title) => send({ title }) : undefined}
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
    <div className="os-root docs" onPaste={paste} onKeyDown={undoPaste}>
      {editor}
    </div>
  );
}

/** The file Alto opened the app on, or one the person picks. */
async function start(): Promise<{ worker?: LiveWorker; problem?: string }> {
  let id: string | undefined;
  try {
    id = (await alto.liveFile())?.actor ?? (await alto.files.open({ kind: "Docs" }))?.ids[0];
  } catch (e) {
    return { problem: `Open Docs from Alto. (${errorText(e)})` };
  }
  if (!id) return { problem: "Open a document from Alto's Home, or make one with New file." };
  try {
    return { worker: await alto.liveWorkers.open(id) };
  } catch (e) {
    return { problem: errorText(e) };
  }
}

void start().then(({ worker, problem }) =>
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
