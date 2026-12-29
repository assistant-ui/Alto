// The Alto host kit, built from this checkout by `pnpm host:kit` (packages/host-kit/kit.ts into
// dist-host/alto-host-kit.js, with its types): the checks and the LiveWorker wrapper run here as the cloud runs them,
// from Alto's own source. altod's start and typecheck scripts build it first.
export * from "../../../dist-host/alto-host-kit.js";
