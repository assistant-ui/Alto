import { ShellError } from "../../lib/shell-error";

/** An error an app sees from a shell capability; `code` is stable. */
export class CapabilityError extends ShellError {
  constructor(
    readonly code: "not-configured" | "denied" | "unavailable" | "bad-request" | "too-large" | "over-limit" | "rate-limited" | "provider" | "not-declared",
    message: string,
  ) {
    super(message);
  }
}

/** The person's AI has no key for the provider the app asked for, and they haven't let another answer it: signed in, the shell asks (ai-instead.ts). */
export class OtherProviderError extends CapabilityError {
  constructor(message: string) {
    super("not-configured", message);
  }
}
