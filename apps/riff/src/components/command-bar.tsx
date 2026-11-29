import { ArrowUp, Loader2 } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import type { AgentRun } from "@shared/protocol";
import { Button } from "appos-ui";
import { useIsMobile } from "@/hooks/use-mobile";

/** How long the bar waits for an accepted command's run to reach the replicated state before going idle anyway. */
const AWAIT_RUN_MS = 20_000;

/**
 * Tells the agent what to do with the map, such as "clean up the whole map" or "merge the two hiring subjects". A
 * reorganize pass carries it out and can rework anything; its progress shows up as a run like any other.
 */
export function CommandBar({
  onCommand,
  runs,
  disabled,
}: {
  /** Starts the run; throws when it can't (another pass is already reworking the map). */
  onCommand: (instruction: string, id: string) => void;
  runs: readonly AgentRun[];
  disabled: boolean;
}) {
  const [text, setText] = useState("");
  const isMobile = useIsMobile();
  // `id` names the run the command becomes. It is picked here, so a resend of the same text after a failure reuses it
  // and the server starts nothing twice, and so the bar can wait for that run to show up instead of flickering idle
  // between the server's answer and the run reaching the replicated state.
  const [state, setState] = useState<{ id?: string; instruction?: string; sending: boolean; error?: string }>({ sending: false });
  const working = runs.some((run) => run.reason.startsWith("Command:") && (run.status === "running" || run.status === "queued"));
  const lastCommand = runs.findLast((run) => run.reason.startsWith("Command:"));
  const failed = lastCommand?.status === "error";
  const arrived = state.id !== undefined && runs.some((run) => run.id === state.id);
  const awaitingRun = state.id !== undefined && !state.sending && !state.error && !arrived;
  // The run normally shows up within a moment; don't spin forever if the stream is down.
  useEffect(() => {
    if (!awaitingRun) return;
    const timer = setTimeout(() => setState((prev) => (prev.id === state.id ? { sending: false } : prev)), AWAIT_RUN_MS);
    return () => clearTimeout(timer);
  }, [awaitingRun, state.id]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const instruction = text.trim();
    if (!instruction) return;
    const id = state.error && state.instruction === instruction && state.id ? state.id : crypto.randomUUID();
    setState({ id, instruction, sending: true });
    Promise.resolve()
      .then(() => onCommand(instruction, id))
      .then(() => {
        setText((current) => (current.trim() === instruction ? "" : current));
        setState((prev) => (prev.id === id ? { id, instruction, sending: false } : prev));
      })
      .catch((error: unknown) =>
        setState((prev) => (prev.id === id ? { id, instruction, sending: false, error: error instanceof Error ? error.message : String(error) } : prev)),
      );
  };

  const busy = state.sending || awaitingRun || working;
  const note = state.error ?? (working || awaitingRun ? "Working on it…" : failed ? `The last command failed: ${lastCommand.error ?? "unknown error"}` : undefined);
  return (
    <form onSubmit={submit} className="mx-auto w-full max-w-3xl px-4 pb-3">
      <div className="flex items-center gap-1 rounded-full border bg-background/90 py-1 pr-1 pl-4 shadow-xs backdrop-blur focus-within:ring-3 focus-within:ring-ring/50">
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={
            disabled
              ? "Commands work once there is a map"
              : // A phone has no room for the example.
                isMobile
                ? "Tell the agent what to change"
                : "Tell the agent what to change, e.g. “clean up the whole map”"
          }
          disabled={disabled}
          maxLength={2000}
          aria-label="Command for the agent"
          className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground md:text-sm"
        />
        <Button type="submit" size="icon-sm" className="rounded-full" disabled={disabled || busy || !text.trim()} aria-label="Send command">
          {busy ? <Loader2 className="animate-spin" /> : <ArrowUp />}
        </Button>
      </div>
      {note && (
        <p role={state.error || failed ? "alert" : "status"} className="mt-1 px-4 text-xs text-muted-foreground">
          {note}
        </p>
      )}
    </form>
  );
}
