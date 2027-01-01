import { Fragment, useEffect, useState } from "react";
import { AiSpendRow } from "./spend-limit";
import { AtprotoGrantRow } from "./atproto-scopes";
import { useAiGateway } from "../../components/use-ai-gateway";
import { useArmed } from "../../components/use-armed";
import { ghostButton } from "../../components/button";
import { settingsAside, settingsHint, settingsSaved } from "../../components/looks";
import { stopVoice } from "../capabilities/voice";
import { loadCloudAi, onCloudAiChanged, putInstead } from "../capabilities/ai-account";
import { BUILT_IN, type InsteadAnswers } from "../../../../../packages/ai/src/providers";
import { onAccount } from "../../account/session";
import { onOutboxChanged, pendingOf, type AccountCap } from "./grant-outbox";
import { CAPABILITIES, allGrants, isProvider, onPermissionsChanged, setGrant, type Capability, type Kept } from "./permissions";

const GRANT_LABEL = { granted: "Allowed", denied: "Not allowed" } as const;

/** Every app's grants, revocable. Shared with App info. `away`: the app isn't on this device, so there's no Allow. */
export function GrantList({ did, appName, grants, away = false }: { did: string; appName: string; grants: Kept; away?: boolean }) {
  // Allow waits as a prompt's yes does: an app can open Settings, and a click meant for the app must not land on it.
  const armed = useArmed();
  const gateway = useAiGateway();
  // Signed in, a change holds at once and waits in the outbox until the account takes it: shown per grant, with why
  // while the account refuses it (grant-outbox.ts tries again).
  const [pending, setPending] = useState<Awaited<ReturnType<typeof pendingOf>>>({});
  useEffect(() => {
    const load = () => void pendingOf(did).then(setPending);
    load();
    return onOutboxChanged((d) => d === did && load());
  }, [did]);
  const [error, setError] = useState<string>();
  const change = (cap: Capability, grant: "granted" | "denied" | undefined) => {
    setError(undefined);
    setGrant(did, cap, grant).catch((e: unknown) => setError(`Not saved: ${e instanceof Error ? e.message : String(e)}`));
  };
  const caps = Object.keys(grants) as Capability[];
  if (caps.length === 0) return <p className={settingsHint}>Nothing asked for yet.</p>;
  return (
    <ul className="grant-list [.settings-pane_&_li]:min-h-12 [.settings-pane_&_li]:m-0 [.settings-pane_&_li]:py-3 [.settings-pane_&_li]:px-0 [.settings-pane_&_li]:border-t [.settings-pane_&_li]:border-t-(color:--dialog-line) [.settings-pane_&_li+li]:mt-0 [&_li]:flex [&_li]:items-center [&_li]:justify-between [&_li]:gap-3 [&_li]:text-body m-0 p-0 list-none [&_li+li]:mt-1.5 [.about_&>li]:py-2.5 [.about_&>li]:px-0 [.about_&>li]:text-[length:inherit] [.about_&>li+li]:m-0 [.about_&>li+li]:[box-shadow:inset_0_1px_var(--start-tile)] [.about_&+.about-list>li:first-child]:[box-shadow:inset_0_1px_var(--start-tile)] [.about_&>li]:flex [.about_&>li]:flex-wrap [.about_&>li]:items-center [.about_&>li]:justify-between [.about_&>li]:gap-[8px_12px]">
      {caps.map((cap) => (
        <Fragment key={cap}>
        <li>
          <span>{CAPABILITIES[cap].label}</span>
          <span className={settingsSaved}>
            <span className={settingsAside}>{GRANT_LABEL[grants[cap]!]}</span>
            {/* A yes whose prompt has a choice (a provider's scopes, AI's daily limit) only that prompt gives, and an app not on this device has no prompt here: Turn off and Ask again, then the app asks. */}
            {!((away || isProvider(cap) || cap === "ai") && grants[cap] !== "granted") && (
              <button
                type="button"
                className={ghostButton}
                disabled={grants[cap] !== "granted" && !armed}
                onClick={() => {
                  if (cap === "microphone") stopVoice(did);
                  change(cap, grants[cap] === "granted" ? "denied" : "granted");
                }}
              >
                {grants[cap] === "granted" ? "Turn off" : "Allow"}
              </button>
            )}
            <button type="button" className={ghostButton} onClick={() => change(cap, undefined)}>
              Ask again
            </button>
          </span>
        </li>
        {pending[cap as AccountCap] && (
          <li>
            <p className={settingsHint} role={pending[cap as AccountCap]!.error ? "alert" : "status"}>
              {pending[cap as AccountCap]!.error
                ? `Not saved to your account yet: ${pending[cap as AccountCap]!.error} Trying again.`
                : "Saving to your account…"}
            </p>
          </li>
        )}
        {cap === "atproto" && grants.atproto === "granted" && <AtprotoGrantRow did={did} />}
        {cap === "ai" && grants.ai === "granted" && !gateway && <AiSpendRow did={did} appName={appName} />}
        {cap === "ai" && grants.ai === "granted" && gateway && (
          <li>
            <p className={settingsHint}>{gateway} counts its AI use. Alto's daily limit doesn't apply.</p>
          </li>
        )}
        {cap === "ai" && grants.ai === "granted" && gateway !== undefined && <InsteadRows did={did} armed={armed} builtIn={gateway === null} />}
        </Fragment>
      ))}
      {error && (
        <li>
          <p className={settingsHint} role="alert">
            {error}
          </p>
        </li>
      )}
    </ul>
  );
}

/** Whether each provider asked about (ai-instead.ts) may answer the app where the one it asks for has no key; `builtIn`: whether Alto's own Claude may, instead of those. */
function InsteadRows({ did, armed, builtIn }: { did: string; armed: boolean; builtIn: boolean }) {
  const [answers, setAnswers] = useState<InsteadAnswers>({});
  const [error, setError] = useState<string>();
  useEffect(() => {
    let live = true;
    const load = () => void loadCloudAi().then((ai) => live && setAnswers(ai?.apps[did]?.instead ?? {}));
    load();
    const off = onCloudAiChanged(load);
    return () => {
      live = false;
      off();
    };
  }, [did]);
  return (
    <>
      {Object.entries(answers).filter(([use]) => (use === BUILT_IN) === builtIn).map(([use, { ok, name }]) => (
        <li key={use}>
          <span>{builtIn ? "Claude Haiku 5.5 for other models" : `${name} for providers without a key`}</span>
          <span className={settingsSaved}>
            <span className={settingsAside}>{ok ? GRANT_LABEL.granted : GRANT_LABEL.denied}</span>
            <button
              type="button"
              className={ghostButton}
              disabled={!ok && !armed}
              onClick={() => {
                setError(undefined);
                putInstead(did, { use, name }, !ok).catch((e: unknown) => setError(`Not saved: ${e instanceof Error ? e.message : String(e)}`));
              }}
            >
              {ok ? "Turn off" : "Allow"}
            </button>
          </span>
        </li>
      ))}
      {error && (
        <li>
          <p className={settingsHint} role="alert">
            {error}
          </p>
        </li>
      )}
    </>
  );
}

export function useGrants(): Awaited<ReturnType<typeof allGrants>> {
  const [all, setAll] = useState<Awaited<ReturnType<typeof allGrants>>>({ known: {}, unread: [] });
  useEffect(() => {
    const load = () => void allGrants().then(setAll);
    load();
    // Who is signed in may be read only now.
    const off = [onPermissionsChanged(load), onAccount(load)];
    return () => {
      for (const stop of off) stop();
    };
  }, []);
  return all;
}
