// The appOS host kit, built from this checkout by `pnpm host:kit` (packages/host-kit/kit.ts into
// dist-host/appos-host-kit.js, with its types): the checks and the LiveWorker wrapper run here as the cloud runs them,
// from appOS's own source. apposd's start, test and typecheck scripts build it first.
export * from "../../../dist-host/appos-host-kit.js";
