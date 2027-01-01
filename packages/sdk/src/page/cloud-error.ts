export class CloudError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: Record<string, unknown>;
  /**
   * For Alto's own code only. Asking again may work. Unless `code` is `"timeout"`, a temporary error means this
   * attempt never sent the app's operation. Mint relies on that to report failure. A timeout can happen after
   * the operation was sent, so it doesn't prove the operation failed.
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
