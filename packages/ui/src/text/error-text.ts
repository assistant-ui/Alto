// What went wrong, in words for a person. An error's own message is written for them, but for a command to the app's
// LiveWorker that Statewire says didn't end well: only a refusal has words of the backend's, and the others are said here.

/** Statewire's StatewireSendError, told by its name: this package has no Statewire of its own to compare with. */
const failureOf = (e: unknown) => (e instanceof Error && e.name === "StatewireSendError" ? (e as Error & { failure: { fate: string; code?: string; message?: string } }).failure : undefined);

/** A refusal needn't have a code. */
export const isRefused = (e: unknown): boolean => failureOf(e)?.fate === "rejected";

/** Why the backend refused a command (its StatewireReject's code); undefined for anything else. */
export const refusedAs = (e: unknown): string | undefined => {
  const failure = failureOf(e);
  return failure?.fate === "rejected" ? failure.code : undefined;
};

/** Whether the backend broke down over a command: it refused nothing, and has no words for it. */
export const brokeOver = (e: unknown): boolean => failureOf(e)?.fate === "failed";

/**
 * Whether a command that failed was carried out: "no", as it hasn't left the page, or "maybe", as nobody said, or it
 * broke off on the way. A "no" isn't final: Statewire (0.38.7) keeps such a command, and sends it once it is connected
 * again, unless the page takes it out of useStatewire's `outbox` (outbox.remove). Undefined for a refusal, and for an error that isn't a command's.
 */
export function carriedOut(e: unknown): "no" | "maybe" | undefined {
  const failure = failureOf(e);
  if (!failure || failure.fate === "rejected") return undefined;
  return failure.fate === "aborted" ? "no" : "maybe";
}

export function errorText(e: unknown): string {
  const did = carriedOut(e);
  if (did === "no") return "This hasn't gone through, as the connection ended. Once it is back, look before you try again.";
  if (did === "maybe") return "It isn't clear whether this went through. Look before you try again.";
  // Statewire's own refusals: a command the backend doesn't have (it comes with no words), or takes otherwise.
  const failure = failureOf(e);
  if (failure && (!failure.message || failure.code === "invalid-params")) return "This couldn't be done. This page may be from before an update: reload it, then try again.";
  return e instanceof Error ? e.message : String(e);
}
