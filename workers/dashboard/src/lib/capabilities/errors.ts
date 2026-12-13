/** An error an app sees from a shell capability; `code` is stable. */
export class CapabilityError extends Error {
  constructor(
    readonly code: "not-configured" | "denied" | "unavailable" | "bad-request" | "too-large" | "over-limit" | "rate-limited" | "provider" | "not-declared",
    message: string,
  ) {
    super(message);
    this.name = "CapabilityError";
  }
}
