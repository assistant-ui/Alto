import type { FramePorts } from "./ports";
import type { Hold } from "../frame-build";
import type { InstalledApp } from "../../../apps/records/model";
import { CloudError } from "../../../platform/cloud/request";
import { loadAccount } from "../../../account/session";
import { cloudWord } from "../../live-workers/hosts";
import type { LiveFile } from "../../../files/livefile/records";
import { modelAnswers } from "../../../apps/drafts/draft-writes";
import { PROVIDER_REFUSALS } from "../../../../../cloud/integrations/connections/connections";
import { UNREACHABLE } from "../../capabilities/ai-budget";
import { whose } from "../../permissions/grant-outbox";
import { askToConnect, askToRaiseLimit, askToSetUpAi, declaredBy, grantsOf, isCapability, isProvider, mayAsk, PROVIDERS, requestPermission, type Capability, type ProviderCapability } from "../../permissions/permissions";
import { atprotoApproves, notDeclared, type Api } from "../../../../../../packages/app-bundle/src/swbn/manifest";
import { PERMISSIONS } from "../../../../../../packages/app-bundle/src/swbn/permissions";
import { CapabilityError } from "../../capabilities/errors";
import { ADD_PAUSED, addCancelled, mayAdd } from "../../../shell/shell-actions";
import { ConnectionError, addedSince, connectionCall, connectionList, loadCloudProvider, removeConnection, requestConnection } from "../../../account/connections/connections-account";
import { askInstead } from "../../capabilities/ai-instead";
import type { FramePost } from "../../../../../../packages/shell/src/sandbox-frame";
import type { ShellRequestOpReply as OpReply, ShellRequestReply as Reply } from "../../../../../../packages/sdk/src/page/shell-request-shapes";
import { mustDeclare } from "./sdk-requests";
import { CHUNK_FAILED, waited } from "../../../platform/browser/stale-chunks";
import { told } from "./sdk-handler";

export function frameCapabilities({ appId, liveFile, started, currentApp, seen, shownYet, showing, hold, canRestart, ports }: {
  appId: string;
  liveFile?: LiveFile;
  started(): Promise<void>;
  currentApp(): Promise<InstalledApp>;
  seen: Promise<void>;
  shownYet(): Promise<boolean>;
  showing(act: () => void): Promise<void>;
  hold?: Hold;
  canRestart: boolean;
  ports: FramePorts;
}) {
  // requestPermission, but a question waits till the person sees the frame (seen); an answer they gave doesn't.
  const ask = async (a: InstalledApp, cap: Capability) => {
    if (!(await grantsOf(a.bundleId))[cap] && !(await shownYet())) return false;
    return requestPermission(a, cap);
  };

  async function ai(port: MessagePort | undefined) {
    // A shell capability (src/runtime/capabilities): a port per call. The
    // permission check, and its prompt, run on the first request.
    if (!port) return;
    return ports.connect(port, async () => {
      await started();
      // How a model is called comes with an app's first call.
      return Promise.all([currentApp(), waited(import("../../capabilities/ai")).catch(() => undefined)]);
    }, ([a, model]) => {
      if (!model) {
        port.postMessage({ error: { code: "unavailable", message: CHUNK_FAILED } });
        port.close();
        return;
      }
      ports.capability((ended) => {
        const answered = modelAnswers(a.bundleId);
        const stop = model.serveAi(port, a.bundleId, {
          allowed: async () => {
            mustDeclare(a, "ai", (m) => new CapabilityError("not-declared", m));
            // Out of sight, as a hover on its tab starts it, it waits also where it is allowed.
            return (await shownYet()) && ask(a, "ai");
          },
          onNotConfigured: () => askToSetUpAi(a),
          onOtherProvider: async () => (await shownYet()) && askInstead(a),
          onOverLimit: () => askToRaiseLimit(a),
          hold: hold && (() => hold("ai")),
          ended: () => {
            answered();
            ended();
          },
        });
        return () => {
          answered();
          stop();
        };
      });
    });
  }

  async function voice(port: MessagePort | undefined) {
    if (!port) return;
    return ports.connect(port, async () => {
      await started();
      return Promise.all([currentApp(), waited(import("../../capabilities/voice")).catch(() => undefined)]);
    }, ([a, voice]) => {
      if (!voice) {
        port.postMessage({ event: "error", code: "unavailable", message: CHUNK_FAILED });
        port.postMessage({ event: "end" });
        port.close();
        return;
      }
      ports.capability((ended) =>
        voice.serveVoice(
          port,
          a.bundleId,
          async () => {
            mustDeclare(a, "microphone", (m) => new CapabilityError("not-declared", m));
            return (await shownYet()) && ask(a, "microphone");
          },
          hold,
          ended,
        ),
      );
    });
  }

  // The person's assistant alone reads the agents on their computers (agents/assistant/hosts.ts). Open as long as this page
  // is, as its backend's port: no call that an update of the app waits for.
  let hostLines: { lines: Promise<ReturnType<typeof import("../../../agents/assistant/hosts").frameHosts>>; end(): void } | undefined;
  function openHosts(post: FramePost) {
    let over = false;
    const lines = (async () => {
      await started();
      const [a, m] = await Promise.all([currentApp(), waited(import("../../../agents/assistant/hosts"))]);
      const made = m.frameHosts(a, liveFile, post);
      // The page went meanwhile: nothing it asked for is opened.
      return over ? { ...made, hear: () => {} } : made;
    })();
    const own = { lines, end: () => ((over = true), void lines.then((l) => l.end(), () => {})) };
    ports.data(() => (hostLines === own && (hostLines = undefined), own.end()));
    return (hostLines = own);
  }
  async function hosts(data: Record<string, unknown>, post: FramePost) {
    const own = hostLines ?? openHosts(post);
    try {
      (await own.lines).hear(data);
    } catch {
      // It didn't load, or the app never started: the next ask tries again.
      if (hostLines === own) hostLines = undefined;
      if (data.ask) post({ type: "alto:experimental-hosts", line: data.line, closed: { code: "unavailable", message: CHUNK_FAILED } });
    }
  }
  /**
   * A page starts in the frame: the calls and lines of the one before it end, whether or not it could say so. Its
   * backend's and file's ports stay: what it wrote as it went may still be on its way.
   */
  function newPage() {
    ports.stopCalls();
    hostLines?.end();
    hostLines = undefined;
  }

  async function connections(data: Record<string, unknown>, event: MessageEvent, post: FramePost) {
    // Connections (apps/examples/gallery/api/frame-protocol.md, "Connections, sign-in & DBAT"): the cloud makes each call with the person's token or key, under
    // what the app's signed manifest declares; the frame never sees one. { op, ... } in, the answer or
    // { error } out:
    //   fetch { id, request }   the connection's { answer }. For a provider ("github", "atproto") the permission
    //                           prompt runs on the first call, and Connect when there is none. A blob's body is bytes.
    //   connect { connection }  the same prompts with no call: { account } (atproto's DID, handle and server)
    //   list                    { connections }: what fetch takes now
    //   add { url, label?, liveWorker? }   Alto's own dialog; { connection: { id } }, or "denied"
    //   remove { id }           one this app added; { removed }
    const msg = event.data as { id?: unknown; op?: unknown; connection?: unknown; request?: unknown; url?: unknown; label?: unknown; liveWorker?: unknown };
    const reply = (body: Record<string, unknown>) => post({ type: `${data.type}:reply`, id: typeof msg.id === "string" ? msg.id : "", ...body });
    await started();
    const a = await currentApp();
    const declared = a.remote ? undefined : a.connections;
    const { op, connection: id } = msg;
    const provider = (op === "fetch" || op === "connect") && isProvider(id) ? id : undefined;
    const words = provider && PROVIDERS[provider];
    const releaseHold = hold?.();
    /**
     * The provider's summary once the app may use it: connected (Connect first, the app's prompt after) and allowed,
     * asking the person if they never answered. Throws what the app's first call would.
     */
    const providerAllowed = async (provider: ProviderCapability) => {
      let p = await loadCloudProvider(provider);
      if (!p?.connected) p = await loadCloudProvider(provider, true);
      if (!p && (await whose())) throw new ConnectionError("unavailable", UNREACHABLE);
      if (p && !p.configured) throw new ConnectionError("not-configured", PROVIDER_REFUSALS[provider]["not-configured"]);
      if (!p?.connected) throw new ConnectionError("not-connected", PROVIDER_REFUSALS[provider]["not-connected"]);
      const denied = new ConnectionError("denied", PROVIDER_REFUSALS[provider].denied);
      // A yes is for the scopes its prompt named (GitHub's write, the Atmosphere's kinds of records): an app
      // that now declares more is asked again, with the prompt that names them.
      // The answer is grantsOf's, which has a no that still waits to reach the account.
      const grant = (await grantsOf(a.bundleId))[provider];
      if (grant === "denied") throw denied;
      if (grant === "unread") throw new ConnectionError("unavailable", UNREACHABLE);
      if (!(await requestPermission(a, provider))) throw denied;
      return p;
    };
    try {
      if (provider ? !declared?.[provider] : !declared) {
        throw new ConnectionError("not-declared", provider ? PROVIDER_REFUSALS[provider]["not-declared"] : "This app doesn't declare alto.connections in its manifest, so Alto keeps no connections for it.");
      }
      if ((await loadAccount()).status !== "signed-in") throw new ConnectionError("not-connected", words ? `Sign in to ${cloudWord()} and connect ${words.name} in Settings.` : `Sign in to ${cloudWord()} first.`);
      if (op !== "list") await seen;
      if (op === "list") {
        reply({ connections: await connectionList(a.bundleId, declared) } satisfies OpReply<"alto:connections", "list">);
      } else if (op === "add") {
        if (!declared!.custom) throw new ConnectionError("not-declared", "This app doesn't declare alto.connections.custom in its manifest.");
        // A dialog, and before it the cloud's probe of the address the app chose: counted as a shell action.
        await showing(() => {}).catch((e: unknown) => {
          throw e instanceof CloudError ? new ConnectionError("rate-limited", e.message) : e;
        });
        if (!mayAdd(appId)) throw new ConnectionError("rate-limited", ADD_PAUSED);
        if (typeof msg.url !== "string") throw new ConnectionError("bad-request", "add({ url }): the server's https address.");
        // For a file's LiveWorker to use it: the file this frame runs, or the one of this app's files the page names.
        const liveWorker = typeof msg.liveWorker === "string" ? msg.liveWorker : liveFile?.actor;
        const file = liveWorker ? await (await waited(import("../../../files/app-scope"))).findOwnFile(a, (o) => o.file.liveWorker === liveWorker) : undefined;
        if (liveWorker && !file) throw new ConnectionError("no-file", "That isn't one of this app's files you can open.");
        const wanted = { url: msg.url, ...(typeof msg.label === "string" ? { label: msg.label } : {}), ...(liveWorker ? { liveWorker } : {}) };
        // The person answered this very question already, on the key's own page, and Alto came back without this app's
        // page (key-ask.ts): the connection the cloud still lists for the app is the answer, with no second dialog.
        const since = await addedSince(a.bundleId, wanted, declared);
        if (since) return reply({ connection: { id: since } } satisfies OpReply<"alto:connections", "add">);
        const added = await requestConnection(a, wanted, file?.title || a.name, () => mayAdd(appId));
        if (added === null) throw new ConnectionError("rate-limited", ADD_PAUSED);
        if (!added) {
          addCancelled(appId);
          throw new ConnectionError("denied", "The connection wasn't added.");
        }
        reply({ connection: added } satisfies OpReply<"alto:connections", "add">);
      } else if (op === "remove") {
        reply({ removed: typeof msg.connection === "string" && (await removeConnection(msg.connection, a.bundleId)) } satisfies OpReply<"alto:connections", "remove">);
      } else if (op === "connect" && provider === "atproto") {
        const p = await providerAllowed(provider);
        // What the app may do that the person's server hasn't approved for Alto yet: they approve it there first.
        const asked = p.connected?.scopes ?? ["repo:*"];
        if ((declared?.atproto?.scopes ?? []).some((s) => !atprotoApproves(asked, s))) throw new ConnectionError("approve", PROVIDER_REFUSALS.atproto.approve);
        const { id: did, login, url } = p.connected!;
        reply({ account: { did: String(did), ...(login !== did ? { handle: login } : {}), url: url! } } satisfies OpReply<"alto:connections", "connect">);
      } else if (op === "fetch" && typeof id === "string") {
        if (provider) await providerAllowed(provider);
        reply({ answer: await connectionCall(a.bundleId, declared, id, msg.request) } satisfies OpReply<"alto:connections", "fetch">);
      } else {
        throw new ConnectionError("bad-request", "Unknown connections request.");
      }
    } catch (e) {
      const said = told(e);
      const err = e instanceof ConnectionError ? e : new ConnectionError(said.error === "unreachable" ? said.error : "unavailable", said.message);
      if (provider && (err.code === "not-connected" || err.code === "reconnect" || err.code === "approve")) {
        const signedOut = (await loadAccount()).status !== "signed-in";
        void seen.then(() => askToConnect(a, provider, signedOut, err.code === "approve"), () => {});
      }
      reply({ error: err.code, message: err.message });
    } finally {
      releaseHold?.();
    }
  }

  async function permission(event: MessageEvent, post: FramePost, /** A request for "ai" was answered; `pressed`: by the person's Allow just now. */ aiAnswered: (pressed: boolean) => Promise<void> | undefined) {
    // { cap, request }: the grant now, or (request) after asking.
    const msg = event.data as { id?: unknown; cap?: unknown; request?: unknown };
    const reply = (body: Record<string, unknown>) =>
      post({ type: "alto:permission:reply", id: typeof msg.id === "string" ? msg.id : "", ...body });
    // Notifications are Alto's to ask about (as the app opens, or from its notice in Notifications), and agent
    // sessions alto.agents' to, and names alto.files.links()'s (cloudRequest): the frame can neither ask for them here nor read them.
    if (!isCapability(msg.cap) || PERMISSIONS[msg.cap].asks !== "frame") {
      reply({ error: "bad-request", message: "Unknown capability." });
      return;
    }
    if (msg.request) await started();
    const a = await currentApp();
    // "ai" and "microphone" only for an app that lists them in alto.apis (or has none): a call to one it doesn't
    // list fails, as the API itself does.
    if (!mayAsk(a.apis, msg.cap)) {
      reply({ error: "not-declared", message: notDeclared(msg.cap as Api) });
      return;
    }
    // A provider only for an app whose signed manifest declares it, signed in to Alto.
    const noProvider = isProvider(msg.cap) && (!declaredBy(a, msg.cap) || a.remote || (await loadAccount()).status !== "signed-in");
    // A browser feature (the clipboard, the local network) only for an app whose manifest declares it, in a frame Alto can
    // relaunch for it. The local network is also asked about as the app opens (AppView).
    const row = PERMISSIONS[msg.cap];
    const noFeature = row.field === "permissions" && (!declaredBy(a, msg.cap) || !canRestart);
    const releaseHold = msg.request ? hold?.() : undefined;
    try {
      const asks = msg.request && msg.cap === "ai" && (await grantsOf(a.bundleId)).ai !== "granted";
      const state = noProvider || noFeature
        ? "denied"
        : msg.request
          ? (await ask(a, msg.cap)) ? "granted" : "denied"
          : (await grantsOf(a.bundleId))[msg.cap];
      if (msg.request && msg.cap === "ai") await aiAnswered(!!asks && state === "granted");
      // An app hears one of three states (alto.permissions.query): an answer that couldn't be read is "prompt" to it,
      // and its request then answers without a question (requestPermission).
      reply({ state: state === undefined || state === "unread" ? "prompt" : state } satisfies Reply<"alto:permission">);
    } finally {
      releaseHold?.();
    }
  }

  return { ai, voice, hosts, newPage, connections, permission };
}
