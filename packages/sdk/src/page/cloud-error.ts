export class CloudError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: Record<string, unknown>;
  /**
   * Asking again may work: nobody answered in time, or the host couldn't tell for a moment or is still loading. Decided
   * where it is thrown, and read only by Alto's own code (unstable_keepUnsent's token, alto-ui's isRetryable): no other
   * app's to rely on.
   * @internal
   */
  readonly temporary: boolean;
  constructor(code: string, message: string, status?: number, details?: Record<string, unknown>);
  /** @internal */
  constructor(code: string, message: string, status?: number, details?: Record<string, unknown>, temporary?: boolean);
  constructor(code: string, message: string, status = 0, details: Record<string, unknown> = {}, temporary = false) {
    super(message);
    this.temporary = temporary;
    this.name = "CloudError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}
