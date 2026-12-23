import { Button, cn, SEGMENT, SEGMENT_ON, SEGMENTS } from "alto-ui";
import { Play, Sparkles, Square } from "lucide-react";
import { useRef, useState, useSyncExternalStore, type DragEvent } from "react";
import { Actions, Flow, type DragAction } from "./flow";
import { MAX_STEPS, type Shortcut, type Step } from "./model";
import { Result, type Snapshot } from "./result";

/** Under a desk's width the flow, the actions and the result take turns in one pane. */
const compact = matchMedia("(width < 64rem)");
function watch(changed: () => void) {
  compact.addEventListener("change", changed);
  return () => compact.removeEventListener("change", changed);
}

export type Pane = "workflow" | "actions" | "result";
type StudioProps = {
  shortcut: Shortcut;
  editable: boolean;
  change: (values: Partial<Shortcut>) => void;
  snapshot?: Snapshot;
  run: () => void;
  /** Ask AI is answering; stop() ends the run. */
  running: boolean;
  stop: () => void;
  pane: Pane;
  show: (pane: Pane) => void;
};

export function Studio({ shortcut, editable, change, snapshot, run, running, stop, pane, show }: StudioProps) {
  const narrow = useSyncExternalStore(watch, () => compact.matches);
  const active = !narrow && pane === "workflow" ? "actions" : pane;
  const workspace = useRef<HTMLDivElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const dragged = useRef<Step | number>(undefined);
  const [drop, setDrop] = useState<number>();
  const { steps } = shortcut;
  const canAdd = editable && steps.length < MAX_STEPS;

  function place(action: Step | number, index: number) {
    const next = [...steps];
    if (typeof action === "number") {
      const [step] = next.splice(action, 1);
      if (!step) return;
      if (index === action) return;
      next.splice(index, 0, step);
    } else {
      if (!canAdd) return;
      next.splice(index, 0, action);
    }
    change({ steps: next });
    if (narrow) show("workflow");
    requestAnimationFrame(() => {
      const row = workspace.current?.querySelectorAll<HTMLElement>(".action")[index];
      row?.scrollIntoView({ block: "nearest" });
      if (narrow) row?.focus({ preventScroll: true });
    });
  }
  const drag: DragAction = (event, action) => {
    dragged.current = action;
    event.dataTransfer.effectAllowed = typeof action === "number" ? "move" : "copy";
    event.dataTransfer.setData("application/x-shortcut-action", "action");
  };
  function endDrag() {
    dragged.current = undefined;
    setDrop(undefined);
  }
  function position(event: DragEvent<HTMLDivElement>) {
    const rows = event.currentTarget.querySelectorAll(".action");
    for (const [i, row] of rows.entries()) {
      const rect = row.getBoundingClientRect();
      if (event.clientY < rect.top + rect.height / 2) return i;
    }
    return steps.length;
  }
  const stale = !!snapshot && snapshot.shortcut !== shortcut;
  const panes: [Pane, string][] = narrow
    ? [
        ["workflow", "Workflow"],
        ["actions", "Actions"],
        ["result", "Result"],
      ]
    : [
        ["actions", "Actions"],
        ["result", "Result"],
      ];
  const switcher = (
    <div ref={tabs} role="group" aria-label="Shortcut views" className={cn(SEGMENTS, "w-full")}>
      {panes.map(([value, label]) => (
        <button
          key={value}
          type="button"
          aria-pressed={active === value}
          className={cn(SEGMENT, "flex flex-1 items-center justify-center gap-1.5", active === value && SEGMENT_ON)}
          onClick={() => show(value)}
        >
          {label}
          {value === "result" && snapshot && active !== "result" && (
            <span
              className={cn("size-1.5 rounded-full", stale ? "bg-muted-foreground" : "bg-emerald-500")}
              aria-label={stale ? "Previous run" : "Run complete"}
            />
          )}
        </button>
      ))}
    </div>
  );
  return (
    <div
      className="flex min-h-0 flex-1 flex-col lg:flex-row"
      onDragEnd={endDrag}
      onKeyDown={(event) => {
        if (event.key === "Escape" && (narrow ? pane !== "workflow" : pane === "result") && !event.defaultPrevented) {
          show("workflow");
          tabs.current?.querySelector("button")?.focus();
        }
      }}
    >
      {narrow && <div className="shrink-0 border-b px-gutter py-1.5">{switcher}</div>}
      <div
        ref={workspace}
        className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-sidebar"
        hidden={narrow && pane !== "workflow"}
        onDragOver={(event) => {
          if (dragged.current === undefined || !editable) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = typeof dragged.current === "number" ? "move" : "copy";
          setDrop(position(event));
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(undefined);
        }}
        onDrop={(event) => {
          if (dragged.current === undefined || !editable) return;
          event.preventDefault();
          const from = dragged.current;
          const before = position(event);
          place(from, typeof from === "number" && before > from ? before - 1 : before);
          endDrag();
        }}
      >
        <Flow shortcut={shortcut} editable={editable} change={change} add={canAdd ? place : undefined} move={place} drag={drag} drop={drop} />
      </div>
      <aside
        className={cn("flex min-h-0 flex-col lg:w-80 lg:shrink-0 lg:border-l xl:w-96", narrow && pane === "workflow" && "hidden")}
        aria-label={active === "result" ? "Result" : "Actions"}
      >
        {!narrow && <div className="flex h-subbar shrink-0 items-center border-b px-3">{switcher}</div>}
        <div className="min-h-0 flex-1 overflow-y-auto" hidden={active !== "actions"}>
          <Actions editable={editable} drag={drag} add={canAdd ? (step) => place(step, steps.length) : undefined} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto" key={snapshot?.id} hidden={active !== "result"}>
          {running ? (
            <div role="status" className="flex flex-col items-center gap-3 px-4 py-12 text-center">
              <Sparkles aria-hidden className="size-5 text-muted-foreground motion-safe:animate-pulse" />
              <p className="text-muted-foreground">Asking AI…</p>
              <Button variant="outline" size="sm" onClick={stop}>
                <Square className="fill-current" />
                Stop
              </Button>
            </div>
          ) : snapshot ? (
            <Result snapshot={snapshot} stale={stale} />
          ) : (
            <div className="flex flex-col items-center gap-3 px-4 py-12 text-center">
              <p className="text-muted-foreground">Run the shortcut to see its list here.</p>
              <Button variant="outline" size="sm" onClick={run}>
                <Play />
                Run
              </Button>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
