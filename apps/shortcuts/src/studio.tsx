import { StopIcon } from "@hugeicons/core-free-icons";
import { alto } from "@alto-os/sdk";
import { IconButton, ShimmerText, TabStrip, useNarrow } from "alto-ui/kit";
import { Panels } from "alto-ui/kit/panels";
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { same } from "../shared/edit";
import { MAX_STEPS, type Shortcut, type Step } from "../shared/model";
import { Actions, type DragAction } from "./actions";
import { Flow } from "./flow";
import type { Typing } from "./parameters";
import { Result, type Snapshot } from "./result";
import { Runner } from "./runner";
import type { Report } from "./use-draft";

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
    <Result key={snapshot.id} snapshot={snapshot} changed={!same(snapshot.shortcut, shortcut)} update={setSnapshot} />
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
