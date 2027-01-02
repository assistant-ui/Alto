import { quietAnswer } from "../picture";
import { getApp, updateApp } from "../../../apps/records/store";
import type { InstalledApp } from "../../../apps/records/model";
import { authorLine } from "../../../apps/catalog/publisher";
import { backendApp } from "../../backend/app";
import { uploadedBuild } from "../../backend/builds";
import { accountNow, loadAccount, personNow } from "../../../account/session";
import { signIn } from "../../../account/sign-in/sign-in";
import { CloudError } from "../../../platform/cloud/request";
import { driveChange } from "../../../files/listing/cloud-cache";
import { CLOUD, parseLiveWorkerId } from "../../../../../../packages/protocol/src/live-workers";
import { NO_ANSWER, liveWorkerHost } from "../../live-workers/hosts";
import { fileShellError } from "../../../platform/telemetry/error-filing";
import { ackRemoved, peekRemoved, takeRemoved } from "../../../files/livefile/removal-log";
import { findLiveWorkerLiveFile, getLiveFile, liveFilesOf, updateLiveFile, type LiveFile } from "../../../files/livefile/records";
import { personHere } from "../../../account/person-here";
import { isBlank } from "../../../files/livefile/blank";
import { liveFileTitle } from "../../../files/livefile/names";
import { accountNeeded, createFile, pickFiles, saveFile } from "../../../files/picker/picker";
import { isBrowseApp, mayListFiles } from "../../../apps/catalog/public-apps";
import { menuFor, pageFor, showFor } from "../../../apps/catalog/store-shown";
import { askOwner } from "../../permissions/owner-prompts";
import { askFolderGone, askGone } from "../../../files/trash/delete-question";
import { agentsCall, appDids, type AgentsWatch } from "../../../agents/sessions/agent-start";
import { listDevApps } from "../../../developer/dev-store";
import { OPEN_DRAFT, type DraftShown, OPEN_LIVE_FILE, FILL_BLANK, type BlankFilled, OPEN_AGENT_SESSION, OPEN_NEW_APP, OPEN_FORK, type ForkAsk, OPEN_SHARE, type ShareAsk, type SheetGate } from "../../../shell/shell-actions";
import { NO_NEW_LINKS, liveFileUrl } from "../../../files/livefile/protocol";
import { updateNow } from "../../../apps/updates/now";
import { isUpload, STOP_UPLOAD, UPLOADING } from "../upload-ask";
import { type Press, unpressed } from "../../permissions/first-open";
import { isTryFile } from "../../../files/trying/try-list";
import { grantsOf, requestPermission } from "../../permissions/permissions";
import { outage } from "../../../../../../packages/app-bundle/src/swbn/range";
import { sdkRequest, mustDeclare, READ_ONLY, type SdkRequestName } from "./sdk-requests";
import type { ShellRequestReply as Reply } from "../../../../../../packages/sdk/src/page/shell-request-shapes";
import type { EmbedOf } from "../../../../../../packages/shell/src/embeds";
import { opensScreens } from "../app-screen-hosts";
import { brokerHello } from "../../dbat/shell";
import { brokerHelloFor } from "../../dbat/remote";
import type { FrameOf } from "../../../../../../packages/shell/src/dbat";
import { connectHost, hostOffline } from "../../dbat/connect";
import { loadHosts } from "../../live-workers/saved-hosts";
import { wholeCharacters } from "../../../../../../packages/protocol/src/file-names";
import { SCREEN_ONLY } from "../../../../../../packages/protocol/src/screen-calls";
import { onShellHost } from "../../../../../../packages/protocol/src/file-host";
import { eraseAppData } from "../erase";
import { launchLinks, openShare } from "../../../files/sharing/open-share";
import { openHomeFile } from "../../../files/opening/open-file";
import { beginsInPage } from "../../../files/drafts/guest-files";
import { getTabs } from "../../../shell/tabs/tabs";
import { moveToHost } from "../../../files/move-to-host";
import { newOf } from "../../../files/create";
import { filesUnread } from "../../../files/listing/unread";
import { background, waited } from "../../../platform/browser/stale-chunks";
import { stillHere } from "../../../shell/tabs/navigation/still-here";

/** Whether `liveWorker` is a file of this app's: the one it runs (`liveFile`), or another of its files the person has. */
export const ownFile = async (appId: string, liveFile: LiveFile | undefined, liveWorker: string): Promise<boolean> =>
  liveFile?.actor === liveWorker || !!liveFile?.actors?.includes(liveWorker) || (await liveFilesOf(appId)).some((g) => g.actor === liveWorker);

/** How long an app's hello waits for its file to move to a host; the SDK gives the whole hello 20 s. */
const MOVE_WAIT_MS = 10_000;

const LOST = "No answer came, so this may be done all the same. Look before you try again.";

/**
 * What an app hears of an error of the shell's: its code, and its message, but the bridge's own words where the shell's may
 * name one of the person's hosts: one that doesn't answer, or a request that failed (Chrome says to where). A change whose
 * answer was lost may be in: "unsure" says so in words made for the app (calls.ts), and any other code gets the bridge's.
 */
export function told(e: unknown): { error: string; message: string } {
  const error = (e as { code?: string })?.code ?? "error";
  if (e instanceof CloudError && e.lost && error !== "unsure") return { error, message: LOST };
  if (error === "unreachable" || error === "no-host" || error === "no-answer" || outage(e)) return { error, message: NO_ANSWER };
  if (e instanceof TypeError) return { error, message: "Alto couldn't do that. Try again in a moment." };
  return { error, message: e instanceof Error ? e.message : String(e) };
}

/** What the Files app's calls, and a change to one of an app's own files, are answered with (src/files/library.ts): read at the first of them, as few apps make one. */
const library = () => waited(import("../../../files/library"));
/** The same for what fewer pages ask, or none as it opens: the app's own files listed, an app added, an upload. */
const ownFiles = () => waited(import("../../../files/app-scope"));
const installs = () => waited(import("../../../apps/install/app-install"));
const uploads = () => waited(import("../upload-files"));

/** The app that asks, as Alto's question before something goes names it. */
const askerOf = (app: InstalledApp) => ({ did: app.bundleId, appName: app.name, icon: app.icon, appKey: app.key, publisher: authorLine(app) });

/** The files whose page was told, as it started, that they begin in it (hello's `unmade`); and those whose page was handed another file since, in the shell's dialog. Each is its frame's own copy of the record. */
const begun = new WeakSet<LiveFile>();
const handed = new WeakSet<LiveFile>();

/** What the @alto-os/sdk SDK in an app's frame asks its shell. `embed`: the frame is a page another app shows. */
export async function cloudRequest(
  app: InstalledApp,
  liveFile: LiveFile | undefined,
  msg: Record<string, unknown>,
  /** The frame's way to a sheet, for a request that only sometimes asks the person (agents-attach, dbat-connect). */
  gate: SheetGate,
  embed?: EmbedOf,
  loadCurrent?: () => Promise<InstalledApp>,
  /** Opens a file the app names, where the frame isn't in a tab of Alto's. */
  opens?: (id: string) => void,
  agents?: AgentsWatch,
  /** Whether the person sees the frame now. */
  looking: () => boolean = () => true,
  /** The press alto:install comes from. */
  press?: Press,
  /** The frame only draws (picture.ts). */
  picture = false,
  /** The frame that asks, and its page's origin: its secret at another host's broker is made for it (alto:dbat-broker). */
  asks?: FrameOf,
): Promise<Record<string, unknown>> {
  // A file another app shows (alto.embedFile) is read-only: its frame starts and reads, and changes nothing through
  // the shell either (no rename, no share, no new file). What an app does by itself as it opens is let go quietly (picture.ts).
  const request = sdkRequest(String(msg.type));
  if (embed?.role === "viewer" && !request?.readOnly) {
    const quiet = quietAnswer(msg);
    if (quiet) return quiet;
    throw new CloudError("read-only", READ_ONLY);
  }
  // A view or locked screen has its own file at most, and an answered card none: neither hears of the app's others, nor
  // reaches the host of any.
  const screen = embed?.role === "viewer" ? embed.screen : undefined;
  if (screen) {
    const elsewhere = () => msg.to !== undefined && msg.to !== liveFile?.actor && !onShellHost(typeof msg.to === "string" ? msg.to : undefined);
    if (msg.type === "alto:files-list" || msg.type === "alto:files-recent" ||
        ((msg.type === "alto:dbat-broker" || msg.type === "alto:dbat-build") && (screen.handled || elsewhere())))
      throw new CloudError("screen-call", SCREEN_ONLY);
  }
  const readCurrent = () => (loadCurrent ? loadCurrent() : getApp(app.id).then((a) => a ?? app));
  if (msg.type === "alto:hello") {
    const preflight = msg.preflight === true;
    // An SDK that says when its app deleted their data (`acks`, then alto:removed-done) keeps them here until it does,
    // so a launch closed before the deletes ran hands them over again. An older SDK's hello takes them.
    const keep = preflight || msg.acks === true;
    const [current, removed] = await Promise.all([readCurrent(), keep ? peekRemoved(app.id) : takeRemoved(app.id)]);
    // One that lists its files may do so as it opens: what does it is on its way by then. Not `waited`: nobody asked yet.
    if (!picture && current.apis?.includes("files")) void background(import("../../../files/app-scope"));
    // Never drain removed files on `<head>` preflight: an app on an older SDK sends its own alto:hello after startup.
    if (preflight && removed.length) return { preflightSkipped: true };
    // A file on this device of an app with LiveWorkers moves to the person's host before the app learns which file it
    // runs (files/move-to-host.ts moveToHost), so the app only ever opens file.actor. No host, or none that answers in time: it
    // stays here for this launch. An app a link brought waits for the first press (first-open.ts): launch moves it then.
    // One that began in its page is made at the first change to it instead (files/move-to-host.ts makeBegun).
    const alone = !!liveFile && liveFile.kind === "local" && !liveFile.actor && !liveFile.live && !liveFile.actors;
    const begins = alone && beginsInPage(current) && (!!liveFile.unmade || (await loadAccount()).status === "signed-out");
    if (begins) begun.add(liveFile);
    if (liveFile && alone && !begins && !embed && !unpressed(current)) {
      const actor = await Promise.race([
        moveToHost(current, liveFile.id).catch(() => {
          fileShellError("move-failed", "A file on this device didn't move to a host");
          return undefined;
        }),
        new Promise<undefined>((r) => setTimeout(r, MOVE_WAIT_MS)),
      ]);
      // The rest of this launch (shares, access) sees the file where it is now.
      if (actor) Object.assign(liveFile, { kind: "cloud", actor });
    }
    return {
      did: current.bundleId,
      name: app.name,
      version: current.version ?? "0",
      ...(current.build !== undefined ? { build: current.build } : {}),
      // The file this frame runs, and local live files deleted since the app last ran.
      ...(liveFile
        ? {
            grain: {
              id: liveFile.id,
              kind: liveFile.kind,
              primary: liveFile.primary === true,
              ...(liveFile.actor ? { actor: liveFile.actor } : {}),
              ...(liveFile.actors ? { actors: liveFile.actors } : {}),
              ...(liveFile.title ? { title: liveFile.title } : {}),
              ...(begins ? { unmade: accountNow().status === "signed-in" ? "account" : true } : {}),
              ...(liveFile.guest ? { guest: true } : {}),
            },
          }
        : {}),
      removed,
      // A page another app shows (packages/shell/src/embeds.ts): which app, and what is selected there now.
      // A file's (alto.embedFile) runs as a viewer at most (`role`): @alto-os/sdk caps its own calls with it too.
      ...(embed ? { embedded: { app: embed.by, ...(embed.role ? { role: embed.role } : {}) }, selection: embed.selection.get() } : {}),
      ...(import.meta.env.VITE_APP_SCREENS === "1" && !embed && !picture && opensScreens(app) && { canEmbedData: true }),
      ...(import.meta.env.VITE_APP_SCREENS === "1" && embed?.screen && { data: embed.screen.hello(), card: embed.screen.card, handled: embed.screen.handled }),
      // DBAT: where this host's broker is (src/runtime/dbat/shell.ts), for the app's own token (backend.token()). A file on
      // another host gets its host's broker only when the app first needs it (alto:dbat-broker): looking it up costs
      // that host a request, and most apps never make a direct call.
      ...(onShellHost(liveFile?.actor) && brokerHello() ? { dbat: brokerHello() } : {}),
    } satisfies Reply<"alto:hello">;
  }
  if (msg.type === "alto:removed-done") {
    if (Array.isArray(msg.ids)) await ackRemoved(app.id, msg.ids.filter((id): id is string => typeof id === "string"));
    return {};
  }
  // The newest copy: an update may have replaced the bundle since launch.
  const current = await readCurrent();
  if (request) mustDeclare(current, request.api, (m) => new CloudError("not-declared", m));
  const did = current.bundleId;
  const here = liveFile?.id ?? app.id;
  // Apps from a URL's server have no bundle, so no build and no cloud backend. An app its host serves has both.
  if (current.remote && msg.type !== "alto:new-grain" && msg.type !== "alto:open-grain" && msg.type !== "alto:set-title") {
    throw new CloudError("unavailable", "Apps from a URL have no Alto cloud backend.");
  }
  const open = opens ?? ((id: string) => void window.dispatchEvent(new CustomEvent(OPEN_LIVE_FILE, { detail: id })));
  // A frame that runs no file yet: the one picked, made or opened in it is its tab's from then on (Layout), so a reload or a
  // copied address has it. The app hears of it as ever, while its page goes. Not one whose page was told that it begins there (makeBegun).
  const blank = !!liveFile && !embed && !picture && isBlank(current, liveFile) && !begun.has(liveFile);
  const fills = blank && !opens && getTabs().includes(liveFile.id);
  const own = fills ? (to: string) => void window.dispatchEvent(new CustomEvent<BlankFilled>(FILL_BLANK, { detail: { from: liveFile.id, to } })) : open;
  /** The LiveWorker picked or made in the shell's dialog. */
  const picked = async (actor: string) => {
    if (liveFile) handed.add(liveFile);
    const file = fills ? await findLiveWorkerLiveFile(app.id, actor) : undefined;
    if (file) own(file.id);
  };
  const name = msg.type as SdkRequestName;
  switch (name) {
    case "alto:new-grain": {
      // alto.newLiveFile(): New, as the app's start page has it (files/create.ts newOf). Opens in its own tab.
      const still = stillHere("pathname");
      const id = await newOf(current);
      if (!id) throw new CloudError("cancelled", "No file was made.");
      const made = await getLiveFile(id);
      // Signed out, an app that keeps its files on hosts alone (files/create.ts newFile).
      if (!made) throw new CloudError("signed-out", accountNeeded(current));
      // Not over another tab the person went to while it was made: the app gets the file either way.
      if (still()) own(made.id);
      // Not `id`: that names the request its reply answers.
      return { file: made.id, kind: made.kind } satisfies Reply<"alto:new-grain">;
    }
    case "alto:files-new": {
      // alto.files.create(): the shell's New dialog; only the file the user made reaches the app.
      const kind = typeof msg.kind === "string" ? msg.kind : undefined;
      const actor = await createFile(current, kind ? { kind } : {});
      if (!actor) throw new CloudError("cancelled", "No file was made.");
      await picked(actor);
      return { actor } satisfies Reply<"alto:files-new">;
    }
    case "alto:files-save": {
      // Canvas's builds of Dec 21, 2026 (0.0.14 on) ask for the Save dialog themselves, on their own ⌘S (alto.files.save(),
      // never released): they get it, and its answer. Remove on Jan 21, 2027, with its row in SDK_REQUESTS.
      const actor = liveFile?.actor;
      if (!actor) throw new CloudError("no-file", "Sign in to save files to your Drive.");
      const latest = await getLiveFile(liveFile.id);
      const suggested = typeof msg.name === "string" && msg.name.trim() ? msg.name.trim() : latest?.title && latest.title !== "Untitled" ? latest.title : current.name;
      const saved = await saveFile(current, actor, { name: suggested });
      if (!saved) throw new CloudError("cancelled", "Nothing was saved.");
      return saved satisfies Reply<"alto:files-save">;
    }
    case "alto:open-grain": {
      // alto.openLiveFile(id): another of this app's own files, in its tab, as App info opens it.
      const file = typeof msg.file === "string" ? await getLiveFile(msg.file) : undefined;
      if (!file || file.app !== app.id) throw new CloudError("no-file", "That file is gone.");
      own(file.id);
      return {} satisfies Reply<"alto:open-grain">;
    }
    case "alto:files-open": {
      // The shell's picker: only what the user picks or makes there reaches the app.
      const kind = typeof msg.kind === "string" ? msg.kind : undefined;
      const files = await pickFiles(current, { multiple: msg.multiple === true, ...(kind ? { kind } : {}) });
      if (!files) throw new CloudError("cancelled", "Nothing was picked.");
      if (!files.workspace) await picked(files.ids[0]);
      else if (fills) own(files.workspace);
      if (liveFile) handed.add(liveFile);
      return files satisfies Reply<"alto:files-open">;
    }
    case "alto:files-links": {
      // alto.files.links(): the person's files, apps and chats by name, once they allowed it; with `ask` false they aren't asked.
      if (msg.ask === false && !(await grantsOf(did)).names) throw new CloudError("not-asked", `${current.name} hasn't asked to see the names of your files.`);
      if (!(await requestPermission(current, "names"))) throw new CloudError("denied", `${current.name} isn't allowed to see the names of your files, apps and chats. Allow it in Settings or App info.`);
      return { links: await (await ownFiles()).linksFor(did) } satisfies Reply<"alto:files-links">;
    }
    case "alto:files-list":
    case "alto:files-recent": {
      // alto.files.list() and recent(): this app's own files the person can reach, what they are and where, never their
      // data, never another app's (src/files/app-scope.ts).
      const { give, listOwn, loadOwnFiles, recentOwn } = await ownFiles();
      const { own, missing } = await loadOwnFiles(current);
      // One of the person's own hosts may be off for long: its files are left out. Without the cloud's it is no list.
      if (missing.includes(CLOUD)) throw filesUnread();
      if (msg.type === "alto:files-list") return { files: give(own, listOwn(own, typeof msg.folder === "string" ? msg.folder : undefined), asks?.frame) } satisfies Reply<"alto:files-list">;
      return { files: give(own, recentOwn(own, msg.limit), asks?.frame) } satisfies Reply<"alto:files-recent">;
    }
    case "alto:files-open-address": {
      // alto.files.open(address): one of those, in its tab.
      const who = personHere();
      const file = await (await ownFiles()).fileAt(current, msg.address, asks?.frame);
      // Another app's, one they can't reach, or nothing: the same answer.
      if (!file) throw new CloudError("no-file", "None of this app's files you can open is at that address.");
      own(await openHomeFile(file, who));
      return {} satisfies Reply<"alto:files-open-address">;
    }
    case "alto:open-web": {
      // alto.requestOpenWeb(): Alto's own prompt opens this frame's file to the open web.
      const actor = liveFile?.actor;
      if (!actor || parseLiveWorkerId(actor)?.host !== "cloud") throw new CloudError("bad-request", "Only files in the Alto cloud open to the web.");
      const title = (await getLiveFile(liveFile.id))?.title || current.name;
      return { ...(await (await waited(import("../../../files/sharing/open-web"))).requestOpenWeb(current, actor, title)) } satisfies Reply<"alto:open-web">;
    }
    case "alto:install": {
      // alto.install(bundle): the app opens in a tab, or Alto asks first (src/apps/install/app-install.ts).
      // By its DID (`did`): the person's store asks Alto to add it.
      const { addByDid, takeBundle } = await installs();
      return { app: msg.did !== undefined ? await addByDid(current, msg.did, msg.pressed === true, open, press, msg.told === true) : await takeBundle(current, msg.bundle, msg.pressed === true, open) } satisfies Reply<"alto:install">;
    }
    // Alto's own Explore alone (store-lists.ts, which has everyone's list with it: read when it is asked for).
    case "alto:store-rows":
      return await (await import("../../../apps/catalog/store-lists")).rowsFor(current);
    case "alto:store-tools":
      return { tools: await (await import("../../../apps/catalog/store-lists")).toolsFor(current, msg.did) };
    case "alto:store-show":
      showFor(current, msg, liveFile?.id);
      return {};
    case "alto:store-menu":
      await menuFor(current, msg, liveFile?.id, msg.frame as DOMRect);
      return {};
    case "alto:store-page":
      pageFor(current, msg);
      return {};
    case "alto:agents-conversation":
    case "alto:agents-start":
    case "alto:agents-can-start":
    case "alto:agents-list":
    case "alto:agents-end":
    case "alto:agents-attach":
    case "alto:agents-detach":
    case "alto:agents-watch":
    case "alto:agents-unwatch":
    case "alto:agents-show": {
      // alto.agents: the person's agent sessions with this frame's file open (src/agents/sessions/agent-start.ts), once they
      // allowed the app (asked at its first call). A frame that runs no file (alto dev's) names the one its page
      // opened (`file`). Only this app's own file counts (agent-start.ts AgentsFile).
      const named = !liveFile && typeof msg.file === "string" ? msg.file : undefined;
      const actor = liveFile ? liveFile.actor : named;
      if (!actor || parseLiveWorkerId(actor)?.host !== "cloud") throw new CloudError("no-file", "Agent sessions open files in the Alto cloud, and this page runs none.");
      // Conversation access always needs a file the shell put in this frame.
      if (msg.type === "alto:agents-conversation" && (!liveFile || liveFile.app !== current.id || liveFile.guest)) throw new CloudError("no-file", "Open the file that started this session.");
      // Whether a start has anything to offer: never worth a question, and nothing is said before they allowed the app.
      if (msg.type === "alto:agents-can-start" && (await grantsOf(current.bundleId)).agents !== "granted") return {} satisfies Reply<"alto:agents-can-start">;
      if (!(await requestPermission(current, "agents"))) throw new CloudError("denied", `${current.name} isn't allowed to use your agent sessions. Allow it in Settings or App info.`);
      return agentsCall(current, { lw: actor, app: appDids(current), of: liveFile?.of }, msg, agents, gate);
    }
    case "alto:drafts-create":
    case "alto:drafts-read":
    case "alto:drafts-write":
    case "alto:drafts-open":
    case "alto:drafts-logs":
      // alto.drafts: apps the person's assistant makes for them (src/apps/drafts/app-drafts.ts). Not from inside another app's page: a draft takes the shell's own page.
      if (embed) throw new CloudError("unavailable", "Drafts are made in the app itself, not in a page another app shows.");
      return (await import("../../../apps/drafts/app-drafts")).draftsCall(current, msg, looking);
    case "alto:storage": {
      // alto.requestStorage(bytes): more room for this frame's file's blobs, within what its host gives, once its owner
      // allows it in Alto's own prompt.
      const actor = liveFile?.actor;
      if (!actor) throw new CloudError("no-file", "This page runs no file to give room to.");
      const title = (await getLiveFile(liveFile.id))?.title || current.name;
      return { ...(await (await waited(import("../../capabilities/storage"))).requestStorage(current, actor, title, msg.bytes)) } satisfies Reply<"alto:storage">;
    }
    case "alto:files-close-open-web": {
      // The Files app only: closes a file it listed (alto.files.all(), openWeb) to the web.
      if (!mayListFiles(did)) throw new CloudError("forbidden", "Only the Files app closes other apps' files.");
      const { closeOpenWebOf } = await library();
      if (typeof msg.key !== "string" || !(await closeOpenWebOf(msg.key))) throw new CloudError("no-file", "That file is gone.");
      return {} satisfies Reply<"alto:files-close-open-web">;
    }
    case "alto:files-do": {
      // The Files app: rename, move, delete (the shell asks first), share, fork and Trash, and its hosts' folders (src/files/library.ts). Any
      // other app: rename, move, delete and share on one of its own files, named by its address (alto.files.list()),
      // as its own start page's menu does; a move names the folder by its path, and the shell asks before a delete.
      const files = mayListFiles(did);
      if (!files) {
        if (!["rename", "move", "delete", "share"].includes(String(msg.op))) throw new CloudError("forbidden", "Only the Files app changes other apps' files.");
        const { fileAt, ownFolderId } = await ownFiles();
        const file = await fileAt(current, msg.key, asks?.frame);
        if (!file) throw new CloudError("no-file", "None of this app's files you can reach is at that address.");
        // No file is behind it: a name would be the app's word alone.
        if (msg.op === "rename" && file.liveFile && isBlank(current, file.liveFile)) throw new CloudError("no-file", "There is no file in it to name yet.");
        const folder = msg.op === "move" ? await ownFolderId(typeof msg.folder === "string" ? msg.folder : "") : undefined;
        if (msg.op === "move" && folder === undefined) throw new CloudError("no-folder", "You have no folder at that path.");
        // No `expect`: an app can't know what Delete does to a file, so the shell always asks about its delete (files/library.ts).
        msg = { ...msg, key: file.key, expect: undefined, ...(folder !== undefined ? { folder } : {}) };
      }
      const { filesChange } = await library();
      return filesChange(did, msg, {
        erase: eraseAppData,
        share: openShare,
        open: (id) => window.dispatchEvent(new CustomEvent(OPEN_LIVE_FILE, { detail: id })),
        askFork: (fork, fileName) => askOwner({ did: fork.bundleId, appName: fork.name, icon: fork.icon, appKey: fork.key, publisher: authorLine(fork), fileName, fork: true }),
        askGone: (question) => askGone(question, askerOf(current)),
        askFolder: (question) => askFolderGone(question, askerOf(current)),
      }, !files);
    }
    case "alto:files-all":
    case "alto:files-open-in": {
      // The Files app only: every file's place, never its data (src/files/library.ts).
      if (!mayListFiles(did)) throw new CloudError("forbidden", "Only the Files app lists every file.");
      const { addLocation, allFiles, APP_OFF_HOME, APP_ON_HOME, listedOnHome, BROWSE_ASKS_AGAIN, BROWSE_PARTS, DOWNLOAD, downloadListed, DRAFT, DROP, dropListed, FORK, forkListed, IN_TRASH, LEAVE, leave, liveFileToOpen, NEW_APP, NEW_LOCATION, OFF_HOME, offHome, REMOVE, removeListed, UNPIN_IT, PIN_IT, pinListed, appSays } = await library();
      if (msg.type === "alto:files-all") return { ...(await allFiles(did, isBrowseApp(did) && (current.build ?? 0) >= BROWSE_ASKS_AGAIN, (current.build ?? 0) >= BROWSE_PARTS)) } satisfies Reply<"alto:files-all">;
      // New › App in Browse.
      if (msg.key === NEW_APP) {
        window.dispatchEvent(new Event(OPEN_NEW_APP));
        return {};
      }
      if (typeof msg.key === "string" && msg.key.startsWith(OFF_HOME)) {
        await offHome(msg.key.slice(OFF_HOME.length));
        return {};
      }
      if (typeof msg.key === "string" && (msg.key.startsWith(APP_ON_HOME) || msg.key.startsWith(APP_OFF_HOME))) {
        const on = msg.key.startsWith(APP_ON_HOME);
        await listedOnHome(msg.key.slice((on ? APP_ON_HOME : APP_OFF_HOME).length), on);
        return {};
      }
      if (typeof msg.key === "string" && msg.key.startsWith(DRAFT)) {
        const id = msg.key.slice(DRAFT.length);
        if (!(await listDevApps()).some((d) => d.id === id)) throw new CloudError("no-app", "That draft is gone.");
        window.dispatchEvent(new CustomEvent<DraftShown>(OPEN_DRAFT, { detail: { id, by: did } }));
        return {};
      }
      if (typeof msg.key === "string" && (msg.key.startsWith(PIN_IT) || msg.key.startsWith(UNPIN_IT))) {
        const on = msg.key.startsWith(PIN_IT);
        await pinListed(msg.key.slice((on ? PIN_IT : UNPIN_IT).length), on);
        return {};
      }
      if (typeof msg.key === "string" && msg.key.startsWith(LEAVE)) {
        await leave(msg.key.slice(LEAVE.length), (question) => askGone(question, askerOf(current)), eraseAppData);
        return {};
      }
      if (typeof msg.key === "string" && msg.key.startsWith(REMOVE)) {
        await removeListed(msg.key.slice(REMOVE.length), (question) => askGone(question, askerOf(current)));
        return {};
      }
      if (typeof msg.key === "string" && msg.key.startsWith(DROP)) {
        await dropListed(msg.key.slice(DROP.length), (question) => askGone(question, askerOf(current)), eraseAppData);
        return {};
      }
      if (typeof msg.key === "string" && msg.key.startsWith(FORK)) {
        await forkListed(msg.key.slice(FORK.length), (forked) => new Promise((answer) => window.dispatchEvent(new CustomEvent<ForkAsk>(OPEN_FORK, { detail: { app: forked, answer } }))));
        return {};
      }
      if (typeof msg.key === "string" && msg.key.startsWith(IN_TRASH)) {
        const id = msg.key.slice(IN_TRASH.length);
        const { trash, sessionsUnread } = await (await waited(import("../../../files/listing/tree"))).loadTrash();
        // Unread, it may be there: its page says what it can.
        if (!sessionsUnread && !trash.some((t) => t.session && t.key === id)) throw new CloudError("no-file", "That isn't in Trash any more.");
        window.dispatchEvent(new CustomEvent(OPEN_AGENT_SESSION, { detail: id }));
        return {};
      }
      if (typeof msg.key === "string" && msg.key.startsWith(DOWNLOAD)) {
        await downloadListed(msg.key.slice(DOWNLOAD.length));
        return {};
      }
      const said = typeof msg.key === "string" ? await appSays(msg.key, msg.pressed === true) : undefined;
      if (said) return { ...said };
      if (typeof msg.key === "string" && msg.key.startsWith(NEW_LOCATION)) {
        await addLocation(msg.key.slice(NEW_LOCATION.length));
        return {};
      }
      // Upload in Library. A drop is no press the browser tells of, so none is asked for: Library brings the bytes, and which app takes them is Alto's to say.
      if (isUpload(msg.key)) {
        if (!isBrowseApp(did)) throw new CloudError("forbidden", "Only Library uploads files.");
        return { ...(await (await uploads()).uploadFile(msg.key)) };
      }
      if (typeof msg.key === "string" && msg.key.startsWith(UPLOADING)) return { ...(await uploads()).uploadShare(msg.key.slice(UPLOADING.length)) };
      if (typeof msg.key === "string" && msg.key.startsWith(STOP_UPLOAD)) {
        (await uploads()).stopUpload(msg.key.slice(STOP_UPLOAD.length));
        return {};
      }
      const key = typeof msg.key === "string" ? msg.key : "";
      const id = key ? await liveFileToOpen(key) : undefined;
      if (!id) throw new CloudError("no-file", "That file is gone.");
      window.dispatchEvent(new CustomEvent(OPEN_LIVE_FILE, { detail: id }));
      return {};
    }
    case "alto:keeps-unsent": {
      // A page of the app keeps what a file of this person's hasn't answered: noted on the app, for what they are asked as they sign out.
      const user = personNow();
      // With the time, each time: an erase that began before it leaves this note where it is (left-in-apps.ts).
      if (user) await updateApp(app.id, { keepsUnsent: (noted = []) => [...noted.filter((note) => (typeof note === "string" ? note : note.user) !== user), { user, at: Date.now() }] });
      return {} satisfies Reply<"alto:keeps-unsent">;
    }
    case "alto:set-title": {
      // The app names the file it runs, as a document names itself (alto.setTitle, whose comment in the SDK says when).
      let title = typeof msg.title === "string" ? wholeCharacters(msg.title.replace(/\s+/g, " ").trim().slice(0, 120)).trim() : "";
      // Without a file there is nothing to name, and on one of this device's an app that was handed another names that one.
      if (blank || (liveFile && handed.has(liveFile) && liveFile.kind === "local")) return {} satisfies Reply<"alto:set-title">;
      // Someone else's file goes by its owner's name for it.
      if (!liveFile || !title || (await getLiveFile(liveFile.id))?.theirs) return {} satisfies Reply<"alto:set-title">;
      // A cloud file its user owns: its name in their files too, until they rename it (workers/cloud/files/drive/tree.ts). Anyone else's: no-file.
      // Not one made to try the app on, which goes by its name (try-files.ts).
      if (liveFile.actor && parseLiveWorkerId(liveFile.actor)?.host === "cloud" && !isTryFile(liveFile.actor)) {
        const named = await driveChange({ op: "rename", auto: true, app: did, id: liveFile.actor, name: title.replace(/[/\\]/g, "-") }).catch(() => undefined);
        // Its tab shows the name it has there: the one the person gave it, or this one. Unanswered, the one it had here.
        title = named?.file.name ?? (await getLiveFile(liveFile.id))?.title ?? title;
      }
      // On this device, and on a host that keeps no names, the name a person gave it stands here (LiveFile.named).
      else if ((await getLiveFile(liveFile.id))?.named) return {} satisfies Reply<"alto:set-title">;
      // Its owner's name may have come meanwhile.
      if (!(await getLiveFile(liveFile.id))?.theirs) await updateLiveFile(liveFile.id, { title });
      return {} satisfies Reply<"alto:set-title">;
    }
    case "alto:share-sheet": {
      // alto.share(id): the shell's one Share sheet for the file, the same for every app.
      const named = typeof msg.actor === "string" ? msg.actor : "";
      // With no file named, the one this frame runs. One still on this device has nobody to share it with yet: the
      // sheet opens all the same, says so, and offers to sign in (files/sharing/share-sheet.tsx).
      const liveWorker = named || (liveFile?.actor ?? "");
      if (!liveWorker) {
        window.dispatchEvent(new CustomEvent<ShareAsk>(OPEN_SHARE, { detail: { app, liveWorker: "", title: liveFile ? liveFileTitle(liveFile, app) : app.name } }));
        return {} satisfies Reply<"alto:share-sheet">;
      }
      if (parseLiveWorkerId(liveWorker)?.host !== "cloud") throw new CloudError("bad-request", "Only files in the Alto cloud are shared here.");
      if (!(await ownFile(app.id, liveFile, liveWorker))) throw new CloudError("no-file", "That isn't one of this app's files.");
      await openShare(app, liveWorker, (await findLiveWorkerLiveFile(app.id, liveWorker))?.title);
      return {} satisfies Reply<"alto:share-sheet">;
    }
    case "alto:share-file": {
      // A link anyone edits by, with no owner (alto.shareFile): none is made any more. A file that has one answers it.
      if (!liveFile) throw new CloudError("no-file", "This app runs no file to share.");
      const now = await getLiveFile(liveFile.id);
      if (!now) throw new CloudError("no-file", "This file is gone.");
      if (now.live) return { url: liveFileUrl(location.origin, now.live.id, now.live.key), created: false } satisfies Reply<"alto:share-file">;
      throw new CloudError("no-new-links", NO_NEW_LINKS);
    }
    case "alto:sign-in": {
      // Read afresh: a tab open since its sign-in ended still holds "signed-in", and would never go sign in.
      // Only from the signed-out state: a frame can't bounce a signed-in user away. Signed in, the app's next call
      // asks the broker again, which asks the host (and the host renews a stale broker cookie).
      if ((await loadAccount(true)).status === "signed-out") signIn(launchLinks.get(here) ?? `/apps/${here}`, false);
      return {} satisfies Reply<"alto:sign-in">;
    }
    case "alto:check-update": {
      // The app asks for its newest build now (alto.checkForUpdate): its feed, applied at once (updateNow).
      const result = await updateNow(app.id, { quiet: embed?.role === "viewer" });
      return { ...result } satisfies Reply<"alto:check-update">;
    }
    case "alto:dbat-broker":
      // An app's own call to a file on another host, or to its server: that host's broker, framed here the first time.
      return brokerHelloFor(await callActor(msg.to, liveFile?.actor), picture || embed?.role === "viewer", asks, !!screen) satisfies Promise<Reply<"alto:dbat-broker">>;
    case "alto:dbat-connect":
      // An app whose target's host refused its token (login_required, consent_required): "Connect <host>", then its
      // broker again. Only the shell's question and the host's own page: the app learns only whether to ask again.
      {
        const actor = await callActor(msg.to, liveFile?.actor);
        const connected = await connectHost(actor, gate);
        // Out of reach for no reason the person can fix here: the app shows its plain offline state, not a sheet.
        return (connected ? { connected } : { connected, ...((await hostOffline(actor)) ? { offline: true } : {}) }) satisfies Reply<"alto:dbat-connect">;
      }
    case "alto:dbat-build":
      // The build the app's own calls to a host name, held by that host first. Only that: the calls themselves go from
      // the app's origin with its own token, never through here.
      {
        // A file on another host: that host holds the build (host-client.ts), not the cloud.
        const named = parseLiveWorkerId(await callActor(msg.to, liveFile?.actor))?.host;
        const other = named && named !== CLOUD ? liveWorkerHost(named) : undefined;
        if (other?.holdBuild) return { hash: await other.holdBuild(backendApp(current), msg.again === true) } satisfies Reply<"alto:dbat-build">;
        return { hash: await uploadedBuild(backendApp(current), msg.again === true) } satisfies Reply<"alto:dbat-build">;
      }
    case "alto:hello":
    case "alto:removed-done":
    case "alto:sign":
    case "alto:old-chats":
      break;
    default:
      name satisfies never;
  }
  throw new CloudError("unknown", "Unknown request.");
}

/**
 * The LiveWorker an app's own call goes to, as its page names it (`to`, @alto-os/sdk's callTarget): a file id, or
 * "server" for the app's server, on this shell's own host (undefined here). A page that names none (an older client)
 * means its own file. The shell looks up and frames a broker only for its own host or one the person saved: any other
 * is refused ("bad-target"), the frame's own file's too, since a link can name a file on any host.
 */
async function callActor(to: unknown, own: string | undefined): Promise<string | undefined> {
  if (to === "server") return undefined;
  const actor = to === undefined ? own : typeof to === "string" ? to : "";
  if (actor === undefined) return undefined;
  const p = parseLiveWorkerId(actor);
  if (!p) throw new CloudError("bad-target", "Name a file or the app's server.");
  // Read from what is saved: just after Alto starts, a saved host may not be registered yet.
  if (p.host === CLOUD || liveWorkerHost(p.host) || (await loadHosts()).hosts.some((h) => h.id === p.host)) return actor;
  throw new CloudError("bad-target", "This Alto doesn't know that file's host.");
}
