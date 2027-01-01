import type { Problem } from "./direct";

/** Mail can also retry an incomplete thread when the host answered without a Problem. */
export function ProblemButton({ problem, onRetry, disabled }: { problem: Problem | undefined; onRetry: () => void; disabled?: boolean }) {
  return (
    <button type="button" className={problem?.signIn ? "solid-btn" : "muted-btn"} disabled={disabled} onClick={onRetry}>
      {problem?.signIn ? "Sign in" : "Try again"}
    </button>
  );
}
