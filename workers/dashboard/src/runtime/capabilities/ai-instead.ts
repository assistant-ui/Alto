// "Use Google for Canvas?": the person's AI gateway app has no key for the provider an app asks for, and another
// would answer; or, with no such app, Alto's built-in AI would, which only has Claude. Alto asks once per app and provider that takes over, and the account keeps the answer.
// It asks as a call of the app's is refused for it, or, for one refused with nobody
// there, as the app next comes into view.
import { loadInstead, putInstead } from "./ai-account";
import type { OtherProvider } from "../../../../../packages/ai/src/providers";
import { listApps } from "../../apps/records/store";
import type { InstalledApp } from "../../apps/records/model";
import { loadAccount } from "../../account/session";
import { appNamed, committedMoves } from "../../apps/updates/identities";
import { grantsOf, insteadNotNow } from "../permissions/permissions";
import { promptQueue } from "../permissions/prompt-queue";
import { authorLine } from "../../apps/catalog/publisher";
import { loadRoles } from "../../account/roles-account";
import { shownName } from "../../../../../packages/protocol/src/shown-name";
import { notice } from "../../platform/browser/stale-chunks";

export interface InsteadPrompt {
  id: number;
  appName: string;
  icon?: string;
  appKey: string;
  publisher: string;
  /** The AI gateway app, as inside a sentence; null for Alto's built-in AI. */
  gateway: string | null;
  question: OtherProvider;
  /** Undefined: closed without an answer. */
  answer: (ok: boolean | undefined) => void;
}

const prompts = promptQueue<InsteadPrompt>();
export const currentInsteadPrompt = prompts.current;
export const onInsteadPrompts = prompts.on;
export const answerInsteadPrompt = prompts.answer;

/** The AI gateway app where this device doesn't have it, and so no name for it. */
const UNNAMED = "Your AI gateway app";

/** The person's AI gateway app by its name; null when Alto serves the calls itself, undefined while that can't be read. */
export async function aiGatewayName(): Promise<string | null | undefined> {
  const roles = await loadRoles();
  if (!roles) return undefined;
  const holder = roles.holders["ai-gateway"];
  if (!holder) return null;
  const apps = await listApps();
  return (appNamed(apps, holder) ?? appNamed(apps, holder, await committedMoves().catch(() => undefined)))?.name ?? UNNAMED;
}

const pending = new Map<string, Promise<boolean>>();

/** A call of the app's was refused for want of the provider's key: asks, and answers whether to send it again. A no holds as a yes does, until Settings changes it; closed without an answer, it is quiet until the person opens the app again. */
export function askInstead(app: InstalledApp): Promise<boolean> {
  const did = app.bundleId;
  const asking = pending.get(did);
  if (asking) return asking;
  const p = (async () => {
    if (insteadNotNow.has(did)) return false;
    const [kept, gateway] = await Promise.all([loadInstead(did), aiGatewayName()]);
    // Nothing to ask any more: a key was added, or another tab answered.
    if (!kept) return true;
    if (gateway === undefined) return false;
    if (kept.answer !== undefined) return kept.answer;
    const { question } = kept;
    // Never over an answer the app is still writing. Where the code that writes one isn't here, none is.
    await import("./ai").then((m) => m.answersEnd(did), () => {});
    const [ok] = await prompts.ask({ appName: shownName(app.name, did), icon: app.icon, appKey: app.key, publisher: authorLine(app), gateway: gateway === UNNAMED ? "your AI gateway app" : gateway, question });
    if (ok === undefined) {
      insteadNotNow.add(did);
      return false;
    }
    try {
      await putInstead(did, question, ok);
    } catch (e) {
      reportError(e);
      notice("Alto couldn't save your answer. Reload and try again.");
      return false;
    }
    return ok;
  })()
    .catch(() => false)
    .finally(() => pending.delete(did));
  pending.set(did, p);
  return p;
}

/** The app came into view: asks what waits for the person's first answer. */
export async function askInsteadOnOpen(app: InstalledApp): Promise<void> {
  const did = app.bundleId;
  if ((await grantsOf(did)).ai !== "granted" || (await loadAccount()).status !== "signed-in") return;
  const kept = await loadInstead(did).catch(() => null);
  if (kept && kept.answer === undefined) await askInstead(app);
}
