import { PlayIcon, StopIcon } from "@hugeicons/core-free-icons";
import { Dialog, Icon, IconButton, ShimmerText, TabStrip, Tip, useNarrow, type Toast } from "alto-ui/kit";
import { commitFirst, composing } from "alto-ui/keys";
import { Panels, usePanels } from "alto-ui/kit/panels";
import { alto } from "@alto-os/sdk";
import { errorText as message } from "alto-ui/error-text";
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { same } from "../shared/edit";
import { Actions, Flow, tooLong, type DragAction, type Typing } from "./flow";
import { MAX_INPUT, MAX_STEPS, type Shortcut, type Step } from "../shared/model";
import { Result, type Snapshot } from "./result";
import { run, RunError } from "./run";

type Report = (toast?: Toast) => void;

function Runner({
  shortcut,
  report,
  running,
  start,
  finish,
}: {
  shortcut: Shortcut;
  report: Report;
  running?: AbortController;
  start: (controller: AbortController) => void;
  finish: (result: Snapshot | "failed" | "stopped") => void;
}) {
  const panels = usePanels();
  const [pending, setPending] = useState<Shortcut>();
  const [note, setNote] = useState("");
  const execute = useRef<HTMLButtonElement>(null);
  const instructions = pending?.steps.filter((step) => step.kind === "ai") ?? [];
  const input = pending?.ask ? note : (pending?.input ?? "");
  const valid = !!input.trim() && input.length <= MAX_INPUT && instructions.every((s) => s.prompt.trim());
  useEffect(() => alto.onRestart(() => (pending || note || running ? false : undefined)), [pending, note, running]);
  useEffect(() => {
    const keyDown = (e: KeyboardEvent) => {
      if (
        !e.defaultPrevented &&
        !composing(e) &&
        !e.repeat &&
        e.key === "Enter" &&
        (e.metaKey || e.ctrlKey) &&
        !document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]') &&
        !commitFirst(e)
      ) {
        e.preventDefault();
        execute.current?.click();
      }
    };
    document.addEventListener("keydown", keyDown);
    return () => document.removeEventListener("keydown", keyDown);
  }, []);

  async function runOn(saved: Shortcut, text: string) {
    setPending(undefined);
    report();
    const controller = new AbortController();
    start(controller);
    try {
      const output = await run(saved, text, controller.signal);
      if (controller.signal.aborted) return;
      finish({ shortcut: saved, output, id: Date.now(), checked: [] });
      if (!panels.isOpen("right")) panels.toggle("right");
    } catch (e) {
      if (controller.signal.aborted) return;
      finish("failed");
      report({
        id: Date.now(),
        text: message(e),
        problem: true,
        action:
          e instanceof RunError && e.settings
            ? {
                label: "Open Settings",
                run: () => void alto.openSettings().catch((error: unknown) => report({ id: Date.now(), text: message(error), problem: true })),
              }
            : undefined,
      });
    }
  }

  return (
    <>
      {running ? (
        <IconButton
          label="Stop"
          className="send is-stop"
          icon={StopIcon}
          onClick={() => {
            running.abort();
            finish("stopped");
          }}
        />
      ) : (
        <Tip label="Run" shortcut="mod+enter">
          <button
            type="button"
            className="tb"
            ref={execute}
            aria-keyshortcuts="Control+Enter Meta+Enter"
            aria-label="Run"
            onClick={() => {
              if (shortcut.ask || shortcut.steps.some((s) => s.kind === "ai")) setPending(shortcut);
              else void runOn(shortcut, shortcut.input);
            }}
          >
            <Icon name={PlayIcon} />
            Run
          </button>
        </Tip>
      )}
      <Dialog
        open={!!pending}
        onOpenChange={(open) => !open && setPending(undefined)}
        title={"Run “" + pending?.name + "”"}
        about={pending?.ask ? "Type or paste a note. It stays out of the file and exports." : undefined}
        foot={
          <>
            <button type="button" className="muted-btn" onClick={() => setPending(undefined)}>
              Cancel
            </button>
            <button type="submit" className="solid-btn" form="run" disabled={!valid}>
              {instructions.length ? "Run with AI" : "Run"}
            </button>
          </>
        }
      >
        <form
          id="run"
          className="run-input"
          onSubmit={(e) => {
            e.preventDefault();
            if (pending && valid) void runOn(pending, input);
          }}
        >
          {pending?.ask && (
            <>
              <div className="field">
                <textarea
                  aria-label="Note"
                  aria-invalid={note.length > MAX_INPUT || undefined}
                  value={note}
                  placeholder="Type or paste a note…"
                  onChange={(e) => setNote(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !composing(e) && !commitFirst(e)) {
                      e.preventDefault();
                      if (!e.repeat) e.currentTarget.form?.requestSubmit();
                    }
                  }}
                />
              </div>
              {tooLong(note)}
            </>
          )}
          {instructions.length > 0 && (
            <>
              <p>Each Ask AI step sends its items and the instruction below to the AI model set up in Alto Settings, at your cost.</p>
              {instructions.map((step, i) => (
                <p className="hint" key={i}>
                  {step.prompt || "Add an instruction to this step."}
                </p>
              ))}
              {!pending?.ask && !input.trim() && <p role="alert">Add a note before running.</p>}
            </>
          )}
        </form>
      </Dialog>
    </>
  );
}

type StudioProps = {
  shortcut: Shortcut;
  typing: Typing;
  editable: boolean;
  change: (values: Partial<Shortcut>) => void;
  report: Report;
  sidebar: ReactNode;
  addShortcut: ReactNode;
  header: ReactNode;
  notice: ReactNode;
};

export function Studio({ shortcut, typing, editable, change, report, sidebar, addShortcut, header, notice }: StudioProps) {
  const narrow = useNarrow();
  const [tab, setTab] = useState("actions");
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [running, setRunning] = useState<AbortController>();
  useEffect(() => () => running?.abort(), [running]);
  useEffect(() => alto.onRestart(() => (snapshot ? false : undefined)), [snapshot]);

  const workspace = useRef<HTMLElement>(null);
  const dragged = useRef<{ action: Step | number; steps: Step[] }>(undefined);
  const [drop, setDrop] = useState<number>();
  const { steps } = shortcut;
  const canAdd = editable && steps.length < MAX_STEPS;

  function place(action: Step | number, index: number) {
    const next = [...steps];
    if (typeof action === "number") {
      const [step] = next.splice(action, 1);
      if (!step || index === action) return;
      next.splice(index, 0, step);
    } else {
      if (!canAdd) return;
      next.splice(index, 0, action);
    }
    change({ steps: next });
    requestAnimationFrame(() => {
      const row = workspace.current?.querySelectorAll<HTMLElement>(".step")[index];
      row?.scrollIntoView({ block: "nearest" });
      if (narrow) row?.focus({ preventScroll: true });
    });
  }
  const drag: DragAction = (event, action) => {
    dragged.current = { action, steps };
    event.dataTransfer.effectAllowed = typeof action === "number" ? "move" : "copy";
    event.dataTransfer.setData("application/x-shortcut-action", "action");
  };
  function endDrag() {
    dragged.current = undefined;
    setDrop(undefined);
  }
  function position(event: DragEvent<HTMLElement>) {
    for (const [i, row] of event.currentTarget.querySelectorAll(".step").entries()) {
      const rect = row.getBoundingClientRect();
      if (event.clientY < rect.top + rect.height / 2) return i;
    }
    return steps.length;
  }

  const result = running ? (
    <div className="row running" role="status">
      <ShimmerText>Asking AI…</ShimmerText>
      <IconButton
        label="Stop"
        className="send is-stop"
        icon={StopIcon}
        onClick={() => {
          running.abort();
          setRunning(undefined);
        }}
      />
    </div>
  ) : snapshot ? (
    <Result key={snapshot.id} snapshot={snapshot} changed={!same(snapshot.shortcut, shortcut)} check={(checked) => setSnapshot({ ...snapshot, checked })} />
  ) : (
    <p className="hint empty">Run the shortcut to see its list here.</p>
  );

  return (
    <div className="studio" onDragEnd={endDrag}>
      <Panels
        left={sidebar}
        right={
          <div role="tabpanel" aria-label={tab === "actions" && editable ? "Actions" : "Result"}>
            {editable && (
              <div hidden={tab !== "actions"}>
                <Actions drag={drag} add={canAdd ? (step) => place(step, steps.length) : undefined} />
              </div>
            )}
            <div hidden={editable && tab !== "result"}>{result}</div>
          </div>
        }
        sizes={{ left: ["208px", "160px", "280px"], right: ["320px", "248px", "420px"] }}
        defaultOpen={{ left: window.innerWidth >= 980, right: true }}
        headers={{
          left: (
            <>
              <span className="library-title">Shortcuts</span>
              {addShortcut}
            </>
          ),
          main: (
            <>
              {header}
              <Runner
                shortcut={shortcut}
                report={report}
                running={running}
                start={(controller) => {
                  if (shortcut.steps.some((step) => step.kind === "ai")) {
                    setRunning(controller);
                    setTab("result");
                  }
                }}
                finish={(next) => {
                  setRunning(undefined);
                  if (next === "failed") {
                    setSnapshot((last) => last && { ...last, rerunFailed: true });
                  } else if (next !== "stopped") {
                    setSnapshot(next);
                    setTab("result");
                  }
                }}
              />
            </>
          ),
          right: editable ? (
            <TabStrip
              label="Shortcut views"
              value={tab}
              onChange={setTab}
              tabs={[
                { id: "actions", label: "Actions", fixed: true },
                { id: "result", label: "Result", fixed: true },
              ]}
            />
          ) : (
            "Result"
          ),
        }}
      >
        <main
          id="content"
          tabIndex={-1}
          ref={workspace}
          className="workflow"
          onDragOver={(e) => {
            if (!dragged.current || !editable) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = typeof dragged.current.action === "number" ? "move" : "copy";
            setDrop(position(e));
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(undefined);
          }}
          onDrop={(e) => {
            if (!dragged.current || !editable) return;
            e.preventDefault();
            const { action, steps: original } = dragged.current;
            endDrag();
            if (!same(original, steps)) return report({ id: Date.now(), text: "The steps changed. Drag again.", problem: true });
            const before = position(e);
            place(action, typeof action === "number" && before > action ? before - 1 : before);
          }}
        >
          <div className="column">
            {notice}
            <Flow {...{ shortcut, editable, change, report, drag, drop, typing }} add={canAdd ? place : undefined} move={place} />
          </div>
        </main>
      </Panels>
    </div>
  );
}
