import { useEffect, useRef, useState } from "react";
import { Dialog, dialogActions } from "../../components/dialog";
import { AppIcon } from "../../components/app-icon";
import { AtprotoScopeList } from "./atproto-scopes";
import { loadCloudProvider, startConnect } from "../../account/connections/connections-account";
import { AI_GATEWAY_DETAIL, CAPABILITIES, GITHUB_WRITE_DETAIL, answerPrompt, dismissSetupNotice, PROVIDERS, type Prompt, type SetupNotice } from "./permissions";
import { openSettings } from "../../shell/settings/open";
import { answerInsteadPrompt, type InsteadPrompt } from "../capabilities/ai-instead";
import { AI_BILLING_DOCS } from "../../name";
import { DEFAULT_LIMIT, type SpendLimit } from "../../../../../packages/ai/src/limits";
import { loadRoles } from "../../account/roles-account";
import { LimitPicker } from "./spend-limit";
import { useArmed } from "../../components/use-armed";
import type { DevicePush } from "../capabilities/push";
import { noticeLine } from "../../components/looks";
import { useCloudSignIn } from "../../account/identity/host-accounts";
import { CLOUD_NAME } from "../../../../../packages/protocol/src/live-workers";

/** "Draw wants to use AI. Set up AI in Settings." The app needs no code for it. */
function SetupDialog({ notice }: { notice: SetupNotice }) {
  const { named } = useCloudSignIn();
  const cloud = named ? CLOUD_NAME : "Alto";
  // A provider to connect: its name, where a sentence starts and inside one.
  const provider = notice.kind && PROVIDERS[notice.kind];
  const [error, setError] = useState<string>();
  const open = () => {
    if (!notice.approve) {
      dismissSetupNotice();
      return openSettings(provider ? "connections" : "ai");
    }
    // To the person's server, as the account they connected: it shows what Alto asks for, and sends them back to Settings.
    void loadCloudProvider("atproto")
      .then((p) => startConnect("atproto", p?.connected?.login))
      .then(dismissSetupNotice, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  return (
    <Dialog
      onClose={dismissSetupNotice}
      heading={`${notice.appName} wants to ${provider ? provider.use : "use AI"}`}
      icon={<AppIcon name={notice.appName} icon={notice.icon} appKey={notice.appKey} />}
    >
      <p className={noticeLine}>
        {!provider
          ? "No AI key yet. Add your AI key in Settings → AI & voice, then try again."
          : notice.signedOut
            ? `${provider.title} works through your ${cloud} account. Sign in to ${cloud}, connect ${provider.name} in Settings, then try again.`
            : notice.approve
              ? `${provider.title} needs to approve what ${notice.appName} may do. You'll go to its sign-in page, then back to Alto.`
              : `${provider.title} isn't connected yet. Connect it in Settings, then try again.`}
      </p>
      {error && (
        <p className={noticeLine} role="alert">
          {error}
        </p>
      )}
      <div className={dialogActions}>
        <button type="button" className="ghost" onClick={dismissSetupNotice}>
          Not now
        </button>
        <button type="button" autoFocus onClick={open}>
          {notice.approve ? "Approve" : provider ? provider.connect : "Set up AI"}
        </button>
      </div>
    </Dialog>
  );
}

/** "Use Google instead?": the person's AI gateway app has no key for the provider an app asks for, and another would answer, or Alto's built-in Claude. Escape: no answer. */
function InsteadDialog({ prompt }: { prompt: InsteadPrompt }) {
  const armed = useArmed();
  const { appName, gateway, question } = prompt;
  const { name, asked, unknown } = question;
  const answer = (ok: boolean | undefined) => answerInsteadPrompt(prompt.id, ok);
  return (
    <Dialog
      onClose={() => answer(undefined)}
      heading={`Use ${name} for ${appName}?`}
      icon={<AppIcon name={appName} icon={prompt.icon} appKey={prompt.appKey} />}
      description={<p>{prompt.publisher}</p>}
    >
      <p className={noticeLine}>
        {appName} asked for {asked}, but {gateway === null ? "Alto's built-in AI only has Claude" : `${gateway} ${unknown ? "doesn't work with it" : `has no ${asked} key`}`}. Use {name} instead?{" "}
        {gateway === null ? "Anthropic" : name} gets what {appName} sends, and charges you for it.
      </p>
      <p className={noticeLine}>
        {gateway === null ? `Claude Haiku 5.5 answers then. Your answer holds for every model that isn't Claude.` : `Your answer holds for every provider ${gateway} has no key for.`} You can change it in Settings, under App permissions.
      </p>
      <div className={dialogActions}>
        <button type="button" className="ghost" autoFocus onClick={() => answer(false)}>
          Not now
        </button>
        <button type="button" disabled={!armed} onClick={() => answer(true)}>
          Use {name}
        </button>
      </div>
    </Dialog>
  );
}

function PromptDialog({ prompt }: { prompt: Prompt }) {
  const answered = useRef(false);
  const cap = CAPABILITIES[prompt.cap];
  const armed = useArmed();
  // AI: the app's daily spend limit, $5/day unless the user picks another.
  const [limit, setLimit] = useState<SpendLimit | undefined>(DEFAULT_LIMIT);
  const ai = prompt.cap === "ai";
  // AI while an AI gateway app holds the role: the cloud sends its calls there, under the gateway's own keys and limits,
  // so this limit doesn't apply and isn't asked (it's kept, at the default, for when Alto serves AI again).
  const [gateway, setGateway] = useState(false);
  useEffect(() => {
    if (!ai) return;
    void loadRoles().then((r) => {
      if (!r?.holders["ai-gateway"]) return;
      setGateway(true);
      // A limit picked (or left invalid) before roles loaded is put back: the picker is gone, so Allow can't wait on it.
      setLimit(DEFAULT_LIMIT);
    });
  }, [ai]);
  // Notifications: this device's part (src/runtime/capabilities/push.ts). Allow turns it on too where it's off, in the click itself, so
  // the browser asks next; why it couldn't shows in Settings. Its code is this question's alone (requestPermission has
  // loaded it by now): no other question waits for it.
  const notifications = prompt.cap === "notifications";
  const [push, setPush] = useState<typeof import("../capabilities/push")>();
  const [device, setDevice] = useState<DevicePush>();
  useEffect(() => {
    if (!notifications) return;
    let live = true;
    let off = () => {};
    void import("../capabilities/push").then(
      (m) => {
        if (!live) return;
        setPush(m);
        off = m.watchDevicePush(setDevice);
      },
      () => {},
    );
    return () => {
      live = false;
      off();
    };
  }, [notifications]);
  const answer = (grant: "granted" | "denied" | undefined) => {
    if (answered.current) return;
    answered.current = true;
    if (push && grant === "granted" && device === "off") void push.turnOnPush().catch(() => {});
    answerPrompt(prompt.id, grant, ai && grant === "granted" ? limit : undefined);
  };
  return (
    <Dialog
      // Escape: no answer; a no, and not asked again in this page till the person decides (requestPermission).
      onClose={() => answer(undefined)}
      heading={`${prompt.appName} ${cap.ask}`}
      icon={<AppIcon name={prompt.appName} icon={prompt.icon} appKey={prompt.appKey} />}
      description={<p>{prompt.publisher}</p>}
    >
      <p className={noticeLine}>
        {gateway
          ? AI_GATEWAY_DETAIL
          : prompt.cap === "github" && prompt.scopes?.includes("write")
            ? GITHUB_WRITE_DETAIL
            : cap.detail}
      </p>
      {prompt.cap === "atproto" && prompt.scopes && <AtprotoScopeList scopes={prompt.scopes} className={noticeLine} />}
      {ai && !gateway && <LimitPicker value={DEFAULT_LIMIT} onChange={setLimit} />}
      {push && device && device !== "on" && (
        <p className={noticeLine}>{device === "off" ? "Allow also turns notifications on for this device; your browser asks next." : push.DEVICE_PUSH_TEXT[device]}</p>
      )}
      <p className={`${noticeLine} [&_a]:text-inherit [&_a]:whitespace-nowrap`}>
        You can change this in Settings.
        {ai && !gateway && <> <a href={AI_BILLING_DOCS} target="_blank" rel="noopener">How AI billing works</a></>}
      </p>
      <div className={dialogActions}>
        <button type="button" className="ghost" autoFocus onClick={() => answer("denied")}>
          Don't allow
        </button>
        <button type="button" disabled={!armed || (ai && limit === undefined)} onClick={() => answer("granted")}>
          Allow
        </button>
      </div>
    </Dialog>
  );
}

export { SetupDialog, InsteadDialog, PromptDialog };
