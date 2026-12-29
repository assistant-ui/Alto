// alto.drafts, as the shell answers it for an app's frame (runtime/sandbox/messages/sdk-handler.ts cloudRequest, the "drafts" entry of alto.apis): an
// app that makes apps, as Chat does. The app has the code and what it does with it (its versions, what it is about).
// Here is only what a web page can't do for itself: Alto keeps the draft with the person's others (dev-store.ts), signs it
// with a key only this device has, runs it on an origin of its own, and hands back what it logs. The person alone renames
// it, deletes it, and puts it on Home, whose copy no app changes.
//
//   create  a new draft of `files`, which shows at once when the person is looking at the app. The answer is its id.
//   read    its files, as they are now: the person may have changed them.
//   write   some of its files in one go (null deletes one): all of them or none. A running draft starts again once the app
//           is done writing (draft-writes.ts).
//   open    shows it, from the person's press in the app.
//   logs    what it logged after `since`, while it runs in this window: with every file there is by then.
//
// For now only the person's assistant may call it (assistant.ts): picking it in Settings says that it can make apps. Losing
// the role ends it at once, a write under way too; its drafts stay the person's, and it may change them again once it has
// the role again. Each call reaches only the drafts this app made (DevApp.madeBy)
// or the person let it into (DevApp.letIn): any other's id answers as one that isn't there. What a draft asks the person
// names these apps (draft-changers.ts, publisher.ts), as they may change it after a yes.
import { assistantNow, isAssistant } from "../../agents/assistant/assistant";
import type { InstalledApp } from "../records/model";
import { CloudError } from "../../platform/cloud/request";
import { createDevApp, getDevApp, MAX_FILE_CHARS, writeFiles } from "../../developer/dev-apps";
import { listDevApps } from "../../developer/dev-store";
import { madeBy, mayChange } from "./draft-changers";
import { startNow, writing } from "./draft-writes";
import { getLogs, runningApps } from "../../lib/logs";
import { OPEN_DRAFT, type DraftShown } from "../../shell/shell-actions";
import { normalizePath } from "../../../../../packages/app-bundle/src/pack";
import { cleanText, shownName } from "../../lib/shown-name";

/** The most drafts one app may have here at once. */
const MAX_DRAFTS = 50;
const MAX_NAME = 80;
/** The most text a draft's files may have together. */
const MAX_CHARS = 32 * 1024 * 1024;

const show = (detail: DraftShown) => window.dispatchEvent(new CustomEvent<DraftShown>(OPEN_DRAFT, { detail }));

const bad = (message: string) => new CloudError("bad-request", `alto.drafts: ${message}`);

const noDraft = () => new CloudError("no-draft", "There is no such draft of this app's here.");

/** Files as an app sent them, by the path a bundle has them at: text, or where `deletes`, null for one to delete. */
function filesOf(v: unknown, deletes: boolean): Record<string, string | null> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw bad('files is an object of texts by path, like { "/index.html": "…" }.');
  const files: Record<string, string | null> = {};
  for (const [given, text] of Object.entries(v)) {
    const named = given.slice(0, 200);
    if (typeof text !== "string" && !(deletes && text === null)) throw bad(`the file ${named} isn't text.`);
    if ((text?.length ?? 0) > MAX_FILE_CHARS) throw tooBig(`${named} is more than 5 MB.`);
    let path: string;
    try {
      path = normalizePath(given);
    } catch (e) {
      throw bad(e instanceof Error ? e.message : String(e));
    }
    if (Object.hasOwn(files, path)) throw bad(`${named} is there twice.`);
    files[path] = text;
  }
  return files;
}

const tooBig = (message: string) => new CloudError("too-big", message);
/** Throws when a draft of these files would be too big. */
function fits(files: Record<string, string>): void {
  if (Object.values(files).reduce((n, text) => n + text.length, 0) > MAX_CHARS) throw tooBig("A draft's files may have 32 MB together.");
}

const notAssistant = (app: InstalledApp) =>
  new CloudError("not-assistant", `Only your assistant can make apps, for now. To let ${shownName(app.name, app.bundleId)} do it, pick it in Alto's Settings, under Roles.`);

/** One alto.drafts call from the frame of `app`. `looking`: whether the person sees that frame now. */
export async function draftsCall(app: InstalledApp, msg: Record<string, unknown>, looking: () => boolean): Promise<Record<string, unknown>> {
  if (!(await isAssistant(app.bundleId, msg.type === "alto:drafts-create" || msg.type === "alto:drafts-write"))) throw notAssistant(app);
  /** Again right before a write: the role may have gone while this waited. */
  const still = () => {
    if (assistantNow()?.did !== app.bundleId) throw notAssistant(app);
  };
  if (msg.type === "alto:drafts-create") {
    const name = cleanText(msg.name, MAX_NAME);
    if (!name) throw bad("a draft needs a name.");
    const files = filesOf(msg.files, false) as Record<string, string>;
    fits(files);
    // One at a time, in every tab, so none is made past the most.
    const id = await navigator.locks.request(`alto-drafts:${app.bundleId}`, async () => {
      if ((await listDevApps()).filter((d) => madeBy(app, d)).length >= MAX_DRAFTS) throw new CloudError("too-many", `${shownName(app.name, app.bundleId)} has ${MAX_DRAFTS} drafts here already. Delete some first: Library lists them.`);
      still();
      return (await createDevApp(name, "empty", { files, madeBy: app.bundleId })).id;
    });
    if (looking()) show({ id, by: app.bundleId, made: true });
    return { draft: id };
  }
  // `draft`, not `id`: that names the request its reply answers.
  const id = typeof msg.draft === "string" ? msg.draft : "";
  const draft = await getDevApp(id);
  if (!draft || !mayChange(app, draft)) throw noDraft();
  switch (msg.type) {
    case "alto:drafts-read":
      return { files: draft.files };
    case "alto:drafts-write": {
      const files = filesOf(msg.files, true);
      await writing(id, app.bundleId, () => writeFiles(id, files, (after) => (still(), fits(after))));
      return {};
    }
    case "alto:drafts-open":
      show({ id, by: app.bundleId });
      return {};
    default: {
      await startNow(id);
      if (!runningApps().includes(id)) throw new CloudError("not-running", "This draft isn't open in this window, so it logs nothing here.");
      return { logs: getLogs(id, { since: typeof msg.since === "number" ? msg.since : 0 }).map(({ seq, level, text }) => ({ seq, level, text })) };
    }
  }
}
