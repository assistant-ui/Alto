// AI spend limits in the shell's UI: the picker (the permission prompt, App
// info, Settings, the "reached its limit" notice) and today's spend.
import { radioKeys } from "alto-ui/keys";
import { typedDollars } from "alto-ui/typed-number";
import { shownName } from "../../../../../packages/protocol/src/shown-name";
import { Dialog, dialogActions } from "../../components/dialog";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppIcon } from "../../components/app-icon";
import { LIMIT_PRESETS, formatLimit, formatMicros, limitUsedUp, parseLimit, type SpendLimit } from "../../../../../packages/ai/src/limits";
import { limitOf, localSpent, onBudgetChanged, setLimit } from "../capabilities/ai-budget";
import { loadCloudAi, onCloudAiChanged } from "../capabilities/ai-account";
import type { Unread } from "./grant-outbox";
import { useAccount } from "../../account/session";
import { dismissLimitNotice, type LimitNotice } from "./permissions";
import { ghostButton } from "../../components/button";
import { noticeLine, settingsAside, settingsHint, settingsSaved } from "../../components/looks";

type Choice = number | "none" | "custom";

const choiceOf = (limit: SpendLimit): Choice =>
  limit === null ? "none" : (LIMIT_PRESETS as readonly number[]).includes(limit) ? limit : "custom";

/** A limit as typed. What isn't an amount is undefined, which turns Save and Allow off. */
const typedLimit = (text: string) => parseLimit(typedDollars(text));

const CHOICES: { value: Choice; label: string }[] = [...LIMIT_PRESETS.map((p) => ({ value: p, label: `$${p}/day` })), { value: "none", label: "No limit" }, { value: "custom", label: "Custom" }];

/**
 * $1, $5, $20 a day, No limit, or a custom amount. `onChange` gets undefined while a custom amount is invalid. One stop
 * for Tab, on the picked one, where the arrow keys choose, as the kit's Segments; a dialog it is in opens with focus there.
 */
export function LimitPicker({ value, onChange, label = "Spend limit" }: { value: SpendLimit; onChange: (l: SpendLimit | undefined) => void; label?: string }) {
  const [choice, setChoice] = useState<Choice>(choiceOf(value));
  const [custom, setCustom] = useState(choiceOf(value) === "custom" && value !== null ? String(value) : "");
  // Picking Custom goes to its field; the arrows only pass over it.
  const [toField, setToField] = useState(true);
  const picked = useRef<HTMLButtonElement>(null);
  // The attribute itself, which a dialog reads as it opens (after this): React's autoFocus only calls focus(), too soon.
  useLayoutEffect(() => picked.current?.setAttribute("autofocus", ""), []);
  const pick = (c: Choice) => {
    setChoice(c);
    if (c === "none") onChange(null);
    else if (c === "custom") onChange(typedLimit(custom));
    else onChange(c);
  };
  return (
    // AI spend limits
    <fieldset className="limit-picker mt-4 mx-0 mb-0 p-0 border-0 min-w-0 [&_legend]:p-0 [&_legend]:mb-2 [&_legend]:text-ui [&_legend]:text-muted-foreground">
      <legend>{label}</legend>
      <div className="limit-choices flex flex-wrap gap-1.5 [&_button]:h-7.5 [&.limit-choices]:[&_button]:py-0 [&.limit-choices]:[&_button]:px-2.5 [&_button]:border [&_button]:border-border [&_button]:rounded-full [&_button]:bg-background [&.limit-choices]:[&_button]:text-foreground [&_button]:[font-family:inherit] [&_button]:[font-weight:inherit] [&_button]:[font-style:inherit] [&_button]:leading-[inherit] [&.limit-choices]:[&_button]:text-ui [&_button]:cursor-pointer [&_button[aria-checked='true']]:border-(color:--accent) [&_button[aria-checked='true']]:bg-(color:--accent) [&.limit-choices]:[&_button[aria-checked='true']]:text-background" role="radiogroup" aria-label={label} onKeyDown={(e) => radioKeys(e, (i) => {
        setToField(false);
        pick(CHOICES[i]!.value);
      })}>
        {CHOICES.map((c) => (
          <button
            key={c.value}
            ref={c.value === choice ? picked : undefined}
            type="button"
            role="radio"
            tabIndex={c.value === choice ? 0 : -1}
            aria-checked={c.value === choice}
            onClick={() => {
              setToField(true);
              pick(c.value);
            }}
          >
            {c.label}
          </button>
        ))}
      </div>
      {choice === "custom" && (
        <label className="limit-custom flex items-center gap-1.5 mt-2.5 text-body [&_input]:w-24 [&_input]:h-8 [&.limit-custom]:[&_input]:py-0 [&.limit-custom]:[&_input]:px-2 [&_input]:border [&_input]:border-border [&_input]:rounded-sm [&_input]:bg-background [&.limit-custom]:[&_input]:text-foreground [&_input]:[font-family:inherit] [&.limit-custom]:[&_input]:text-[length:inherit] [&_input]:[font-weight:inherit] [&_input]:[font-style:inherit] [&_input]:leading-[inherit]">
          <span>$</span>
          <input
            inputMode="decimal"
            autoFocus={toField}
            aria-label="Custom limit in dollars a day"
            value={custom}
            onChange={(e) => {
              setCustom(e.target.value);
              onChange(typedLimit(e.target.value));
            }}
          />
          <span>a day</span>
        </label>
      )}
    </fieldset>
  );
}

/** The app's limit, read again as it changes and once an "unread" one reads; undefined while it is first read. */
function useLimit(did: string): SpendLimit | Unread | undefined {
  const [limit, setLimit] = useState<{ did: string; limit: SpendLimit | Unread }>();
  useEffect(() => {
    let live = true;
    const load = async () => {
      const limit = await limitOf(did);
      if (live) setLimit({ did, limit });
    };
    void load();
    const offBudget = onBudgetChanged((d, what) => d === did && what === "limit" && void load());
    const offCloud = onCloudAiChanged(() => void load());
    return () => {
      live = false;
      offBudget();
      offCloud();
    };
  }, [did]);
  return limit?.did === did ? limit.limit : undefined;
}

/**
 * What the app spent today: from the account when signed in (its key serves both paths there; "unread" while it can't
 * be), else this device's meter.
 */
function useSpent(did: string): number | Unread | undefined {
  const account = useAccount();
  const [spent, setSpent] = useState<number | Unread>();
  useEffect(() => {
    let live = true;
    const load = async (force = false) => {
      const cloud = account.status === "signed-in" ? await loadCloudAi(force) : undefined;
      const now = cloud ? (cloud.apps[did]?.spent ?? 0) : cloud === null ? "unread" : await localSpent(did);
      if (live) setSpent(now);
    };
    void load(true);
    const offBudget = onBudgetChanged((d) => d === did && void load());
    const offCloud = onCloudAiChanged(() => void load());
    return () => {
      live = false;
      offBudget();
      offCloud();
    };
  }, [did, account.status]);
  return spent;
}

/** App info and Settings: "Today $0.12 of $5/day", and Change. */
export function AiSpendRow({ did, appName }: { did: string; appName: string }) {
  const limit = useLimit(did);
  const spent = useSpent(did);
  /** A new object each time it opens: a late answer closes only the one it was sent from. */
  const [editing, setEditing] = useState<object>();
  if (limit === undefined || spent === undefined) return null;
  if (limit === "unread")
    return (
      <li>
        <p className={settingsHint}>Can't read its AI limit from your Alto account right now.</p>
      </li>
    );
  return (
    <>
      <li className="ai-spend [.grant-list_&_strong]:font-book">
        <span>
          {spent === "unread" ? "Limit" : <>Today <strong>{formatMicros(spent)}</strong></>}
          <span className={settingsAside}>{limit === null ? " · No limit" : spent === "unread" ? ` ${formatLimit(limit)}` : ` of ${formatLimit(limit)}`}</span>
        </span>
        <span className={settingsSaved}>
          <button type="button" className={ghostButton} onClick={() => setEditing((v) => (v ? undefined : {}))} aria-expanded={!!editing}>
            Change limit
          </button>
        </span>
      </li>
      {editing && (
        <li className="ai-spend-edit [.grant-list_&]:block">
          <LimitEditor
            did={did}
            value={limit}
            label={`${shownName(appName, did)}'s AI spend limit`}
            onDone={() => setEditing((now) => (now === editing ? undefined : now))}
          />
        </li>
      )}
    </>
  );
}

function LimitEditor({ did, value, label, onDone }: { did: string; value: SpendLimit; label: string; onDone: () => void }) {
  const [draft, setDraft] = useState<SpendLimit | undefined>(value);
  const [error, setError] = useState<string>();
  return (
    <form
      className="limit-editor [&_.dialog-actions]:mt-3 [&_.dialog-actions]:gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (draft === undefined) return;
        // Signed in, it waits in the outbox until the account takes it; Settings shows it waiting or refused.
        setLimit(did, draft).then(onDone, (err: unknown) => setError(err instanceof Error ? err.message : String(err)));
      }}
    >
      <LimitPicker value={value} onChange={setDraft} label={label} />
      {error && (
        <p className={settingsHint} role="alert">
          {error}
        </p>
      )}
      <div className={dialogActions}>
        <button type="button" className="ghost" onClick={onDone}>
          Cancel
        </button>
        <button disabled={draft === undefined}>Save</button>
      </div>
    </form>
  );
}

/**
 * What the app has of its limit now, as the account or this device has it: "used-up"; "partly" or "unspent" where its
 * last call was refused because it could go over. Undefined while that is read.
 */
function useUse(did: string): "used-up" | "partly" | "unspent" | undefined {
  const limit = useLimit(did);
  const spent = useSpent(did);
  if (limit === undefined || spent === undefined) return undefined;
  if (limit === "unread" || spent === "unread" || !spent) return "unspent";
  return limitUsedUp(limit, spent) ? "used-up" : "partly";
}

/** When limits reset, midnight UTC (utcDay), by the clock here. */
const resetsAt = () => new Date(new Date().setUTCHours(24, 0, 0, 0)).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** "Draw reached its daily AI spend limit. It resets at 4:00 PM.", or that a request of its could go over it, with when it resets if it spent some of it today, bottom of the screen, with "Raise limit". */
export function LimitNoticeBar({ notice }: { notice: LimitNotice }) {
  const [raising, setRaising] = useState(false);
  return raising ? <RaiseDialog notice={notice} onClose={dismissLimitNotice} /> : <LimitBar notice={notice} onRaise={() => setRaising(true)} />;
}

function LimitBar({ notice, onRaise }: { notice: LimitNotice; onRaise: () => void }) {
  const use = useUse(notice.did);
  if (use === undefined) return null;
  return (
    <div className="ai-limit-notice fixed left-1/2 [transform:translateX(-50%)] z-50 flex items-center gap-2 w-max max-w-[calc(100vw_-_32px)] py-2 pr-2 pl-3.5 border border-border rounded-md bg-background text-foreground text-ui [box-shadow:0_4px_16px_rgb(0_0_0_/_0.12)] bottom-[calc(16px_+_var(--safe-bottom))] [&_span]:flex-1 [&_span]:min-w-0" role="status">
      <span>{`${use === "used-up" ? `${notice.appName} reached its daily AI spend limit.` : `A request could take ${notice.appName} over its AI spend limit.`}${use === "unspent" ? "" : ` It resets at ${resetsAt()}.`}`}</span>
      <button type="button" className={ghostButton} onClick={dismissLimitNotice}>
        Dismiss
      </button>
      <button type="button" onClick={onRaise}>
        Raise limit
      </button>
    </div>
  );
}

function RaiseDialog({ notice, onClose }: { notice: LimitNotice; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const value = useLimit(notice.did);
  const use = useUse(notice.did);
  if (value === undefined || use === undefined) return null;
  return (
    <Dialog
      ref={ref}
      onClose={onClose}
      heading={`${notice.appName}'s AI spend limit`}
      icon={<AppIcon name={notice.appName} icon={notice.icon} appKey={notice.appKey} />}
    >
      {value === "unread" ? (
        <>
          <p className={noticeLine}>Can't reach your Alto account right now, so its limit can't be read. It shows here once it can.</p>
          <div className={dialogActions}>
            <button type="button" className="ghost" onClick={() => ref.current?.close()}>
              Close
            </button>
          </div>
        </>
      ) : (
        <>
          <p className={noticeLine}>{`${use === "used-up" ? `It reached ${formatLimit(value)}. A higher limit lets it keep going` : `Its last request could go over ${formatLimit(value)}. A higher limit can make room for it`}${use === "unspent" ? "." : `; limits reset at midnight UTC, ${resetsAt()} here.`}`}</p>
          <LimitEditor did={notice.did} value={value === null ? null : nextUp(value)} label="New limit" onDone={() => ref.current?.close()} />
        </>
      )}
    </Dialog>
  );
}

/** The next preset above a limit, as the picker's suggestion. */
const nextUp = (limit: number): SpendLimit => LIMIT_PRESETS.find((p) => p > limit) ?? null;
