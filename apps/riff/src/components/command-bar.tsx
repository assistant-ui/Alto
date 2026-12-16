import { ArrowUp, Loader2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import type { AgentRun } from "@shared/protocol";
import { Button } from "appos-ui";
import { useIsMobile } from "@/hooks/use-mobile";

/**
 * Tells the agent what to do with the map, such as "clean up the whole map" or "merge the two hiring subjects". A
 * reorganize pass carries it out and can rework anything; its progress shows up as a run like any other.
 */
export function CommandBar({
  onCommand,
  onUndo,
  runs,
  disabled,
}: {
  /** Starts the run; throws when it can't (another pass is already reworking the map). */
  onCommand: (instruction: string) => void;
  /** Puts back the map from before the latest rework, while nothing else changed it since. */
  onUndo?: () => void;
  runs: readonly AgentRun[];
  disabled: boolean;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const isMobile = useIsMobile();
  const working = runs.some((run) => run.reason.startsWith("Command:") && run.status === "running");
  const lastCommand = runs.findLast((run) => run.reason.startsWith("Command:"));
  const failed = lastCommand?.status === "error";

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const instruction = text.trim();
    if (!instruction) return;
    try {
      onCommand(instruction);
      setText("");
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const note = error ?? (working ? "Working on it…" : failed ? `The last command failed: ${lastCommand.error ?? "unknown error"}` : onUndo && "The agent reworked the map.");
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
        <Button type="submit" size="icon-sm" className="rounded-full" disabled={disabled || working || !text.trim()} aria-label="Send command">
          {working ? <Loader2 className="animate-spin" /> : <ArrowUp />}
        </Button>
      </div>
      {note && (
        <p role={error || failed ? "alert" : "status"} className="mt-1 flex items-center gap-2 px-4 text-xs text-muted-foreground">
          {note}
          {onUndo && (
            <Button type="button" variant="link" size="xs" className="px-0" onClick={onUndo}>
              Undo
            </Button>
          )}
        </p>
      )}
    </form>
  );
}
