// A check of a bundle that says no. One that couldn't be made is an outage at its host (outage) or its publisher (PublisherUnavailableError).

/**
 * What a VerifyError is: a bundle that fails its checks (one that doesn't parse too: sections.ts FormatError), an update no newer than what runs, a build this copy won't run
 * again (release.ts ranRefuses), or one below the floor its DID document sets now (identity.ts buildFloorFromDidDocument).
 */
export type VerifyCode = "verify" | "not-newer" | "rollback" | "same-build" | "below-floor";

export class VerifyError extends Error {
  readonly code: VerifyCode;
  constructor(message: string, code: VerifyCode = "verify") {
    super(message);
    this.code = code;
  }
}
