// What the cloud answers of the person's store (workers/cloud/apps/publishing/mint.ts), and how the page says it.
import type { LiveWorker } from "@alto-os/sdk";
import type { Links, MintApp } from "../../../workers/cloud/apps/publishing/mint";
import type { Deployment as Deployed, Promotion } from "../../../workers/cloud/apps/publishing/mint-core";

export type App = MintApp;
export type Deployment = Deployed & { links: Links };
/** `catalog`: its page on alto.town. */
export type Store = { slug: string; created: number; catalog: string };
/** An app with its newest deploys, and what was put in production, the newest first. */
export type Detail = { app: App; deployments: Deployment[]; promotions: Promotion[] };

/** One thing asked of the store, through this app's LiveWorker (backend/src/index.ts). */
export type Ask = <T>(op: string, input?: Record<string, unknown>) => Promise<T>;
export const askOf =
  (worker: LiveWorker): Ask =>
  (op, input = {}) =>
    worker.call("mint", op, input);

const DAY = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
export const day = (ms: number) => DAY.format(ms);
