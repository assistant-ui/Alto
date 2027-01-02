import { PlayIcon, StopIcon } from "@hugeicons/core-free-icons";
import { alto } from "@alto-os/sdk";
import { errorText as message } from "alto-ui/error-text";
import { commitFirst, composing } from "alto-ui/keys";
import { Dialog, Icon, IconButton, Tip } from "alto-ui/kit";
import { usePanels } from "alto-ui/kit/panels";
import { useEffect, useRef, useState } from "react";
import { MAX_INPUT, type Shortcut } from "../shared/model";
import type { Snapshot } from "./result";
import { run, RunError } from "./run";
import { tooLong } from "./source";
import type { Report } from "./use-draft";

export function Runner({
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
  // An answer can come long after Run: the panel is then as it is now, not as it was.
  const panels = useRef<ReturnType<typeof usePanels>>(null!);
  panels.current = usePanels();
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
      if (!panels.current.isOpen("right")) panels.current.toggle("right");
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
