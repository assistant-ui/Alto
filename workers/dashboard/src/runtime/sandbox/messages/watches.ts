import type { InstalledApp } from "../../../apps/records/model";
import type { LiveFile } from "../../../files/livefile/records";
import { CHAT_ENTRY } from "../../../apps/catalog/public-apps";
import { watchAiGateway } from "../../../account/roles-account";
import { addAiKey, askForAiKey, watchKeyNeeded } from "../../../agents/assistant/ai-key";
import { giveTold } from "../../../agents/assistant/told";
import { waited } from "../../../platform/browser/stale-chunks";
import type { Front } from "../../../agents/assistant/assistant";
import { frameUses } from "../../../agents/assistant/offers";
import { watchAgents, type AgentsWatch } from "../../../agents/sessions/agent-start";
import { pushLog } from "../logs";
import type { Press, TurnPress } from "../../permissions/first-open";
import type { FramePost } from "../../../../../../packages/shell/src/sandbox-frame";
import type { EmbedOf } from "../../../../../../packages/shell/src/embeds";

/** The most listeners alto.onInstalled keeps for one frame. */
const WATCHES_MAX = 8;

export function frameWatches(front: Front | undefined, embed: EmbedOf | undefined, liveFile: LiveFile | undefined, post: FramePost, signal: AbortSignal) {
  // The frame's alto.agents.watch: its sessions, posted to it alone as they change, until it stops watching or closes.
  let unwatchAgents: (() => void) | undefined;
  const agentsWatch: AgentsWatch = {
    signal,
    post,
    conversations: new Map(),
    watch: (file, first) => {
      // The sessions were read first, and the frame may have closed meanwhile: nothing would stop it.
      if (signal.aborted) return;
      unwatchAgents?.();
      unwatchAgents = watchAgents(file, first, (sessions) => post({ type: "alto:agents", sessions }));
    },
    unwatch: () => {
      unwatchAgents?.();
      unwatchAgents = undefined;
    },
  };

  // A shown page hears the selection of the app that shows it as it changes.
  const offSelection = embed?.selection.subscribe(() => post({ type: "alto:selection", selection: embed.selection.get() }));

  // The assistant's page asked for what is in front (alto.onAssistantContext, alto.onSelection): it hears each change of
  // either from then on.
  let offFront: (() => void) | undefined;
  /** Chat asked whether an app holds the AI gateway role. */
  let offGateway: (() => void) | undefined;
  /** Chat asked whether its answers lack an AI key. */
  let key: ReturnType<typeof watchKeyNeeded> | undefined;
  /** Chat's page takes what the person said to it elsewhere in Alto. */
  let said: ReturnType<typeof giveTold> | undefined;
  /** alto.onInstalled's listeners in this frame, by the ids the page gave them. */
  const watches = new Map<string, () => void>();
  let sent: string[] = [];
  const tellFront = () => {
    const { context, selection } = front!.get();
    const now = [JSON.stringify(context), JSON.stringify(selection)];
    if (now[0] !== sent[0]) post({ type: "alto:assistant-context", context });
    if (now[1] !== sent[1]) post({ type: "alto:selection", selection });
    sent = now;
  };

  function context() {
    // Only the frame the shell put in the assistant's panel is told anything.
    if (!front) return;
    offFront ??= front.subscribe(tellFront);
    sent = [];
    tellFront();
  }

  /** What the app in front offers the assistant, and its calls. */
  let uses: ReturnType<typeof frameUses> | undefined;
  function offered(app: InstalledApp, data: Record<string, unknown>, press: Promise<Press | undefined>, loose?: Promise<TurnPress | undefined>) {
    if (embed || (!front && app.bundleId !== CHAT_ENTRY.id)) return;
    uses ??= frameUses(front, app, (m) => !signal.aborted && post(m));
    uses.hear(data, press, loose);
  }

  function gateway(app: InstalledApp) {
    // Chat's alone (apps/chat/src/gateway.ts): which models it can offer. Not whose app it is.
    if (embed || app.bundleId !== CHAT_ENTRY.id) return;
    offGateway?.();
    offGateway = watchAiGateway((held) => !signal.aborted && post({ type: "alto:ai-gateway", held }));
  }

  function aiKey(app: InstalledApp, data: Record<string, unknown>, /** The person just pressed in the frame, and it may put something before them. */ pressed: () => boolean) {
    // Chat's alone (apps/chat/src/key.ts). It hears yes or no, and never the key, whose it is or what is wrong with it.
    if (embed || app.remote || app.bundleId !== CHAT_ENTRY.id) return;
    if (data.add === true) return void (pressed() && addAiKey());
    // Its message waits for the answer, which is the same yes or no.
    if (data.ask === true) {
      uses?.waits();
      return void Promise.resolve(pressed() && askForAiKey()).then(async (saved) => {
        await uses?.answered(saved, false);
        key?.again();
      });
    }
    key?.stop();
    key = watchKeyNeeded((needed) => !signal.aborted && post({ type: "alto:ai-key", needed }));
  }

  /** The person answered whether the app may use AI, or had before (no press): the last thing asked for a message that waits. */
  const aiAnswered = (pressed: boolean) => uses?.answered(pressed, true);

  function conversation(app: InstalledApp, data: Record<string, unknown>) {
    // Chat's alone, the person's words with it: in its own tab, not in the assistant's panel (agents/assistant/told.ts).
    if (embed || app.bundleId !== CHAT_ENTRY.id) return;
    if (typeof data.took === "string") {
      said?.took(data.took);
      return;
    }
    said?.stop();
    said = giveTold(front ? undefined : liveFile?.id, (what) => !signal.aborted && post({ type: "alto:said", ...what }));
  }

  function history(app: InstalledApp, data: Record<string, unknown>) {
    // Chat's alone, in the assistant's panel: its conversations, for the panel's head (agents/assistant/history.ts).
    if (embed || !front || app.bundleId !== CHAT_ENTRY.id) return;
    front.history.told(data, post);
  }

  function installed(app: InstalledApp, data: Record<string, unknown>) {
    // alto.onInstalled: only the person's store is told anything (app-install.ts). `dids` missing: it stops listening.
    if (embed || typeof data.id !== "string") return;
    watches.get(data.id)?.();
    watches.delete(data.id);
    if (data.dids !== undefined && watches.size < WATCHES_MAX) {
      const id = data.id;
      let over = false;
      let off = () => {};
      watches.set(id, () => ((over = true), off()));
      void waited(import("../../../apps/install/app-install")).then((m) => m.watchInstalled(app, data.dids, (here) => !over && !signal.aborted && post({ type: "alto:installed", id, here }))).then(
        (stop) => (over || signal.aborted ? stop() : (off = stop)),
        (e: unknown) => pushLog(app.id, { level: "warn", text: `alto.onInstalled hears nothing: ${e instanceof Error ? e.message : String(e)}`, time: Date.now() }),
      );
    }
  }

  return {
    agents: agentsWatch,
    context,
    offered,
    gateway,
    aiKey,
    aiAnswered,
    conversation,
    history,
    installed,
    dispose() {
      agentsWatch.unwatch();
      for (const stop of agentsWatch.conversations.values()) stop();
      offSelection?.();
      offFront?.();
      uses?.end();
      front?.history.left(post);
      offGateway?.();
      key?.stop();
      said?.stop();
      for (const off of watches.values()) off();
    },
  };
}
