// AI spend limits in the shell's UI: the picker (the permission prompt, App
// info, Settings, the "reached its limit" notice) and today's spend.
import { shownName } from "../lib/shown-name";
import { useEffect, useRef, useState } from "react";
import { AppIcon } from "./AppIcon";
import { LIMIT_PRESETS, MAX_LIMIT, formatLimit, formatMicros, parseLimit, type SpendLimit } from "../lib/ai-spend";
import { limitOf, localSpent, onBudgetChanged, setLimit } from "../lib/ai-budget";
import { loadCloudAi, onCloudAiChanged } from "../lib/ai-account";
import { useAccount } from "../lib/cloud";
import { currentLimitNotice, dismissLimitNotice, onPrompts, type LimitNotice } from "../lib/permissions";

type Choice = number | "none" | "custom";

const choiceOf = (limit: SpendLimit): Choice =>
  limit === null ? "none" : (LIMIT_PRESETS as readonly number[]).includes(limit) ? limit : "custom";

/** $1, $5, $20 a day, No limit, or a custom amount. `onChange` gets undefined while a custom amount is invalid. */
export function LimitPicker({ value, onChange, label = "Spend limit" }: { value: SpendLimit; onChange: (l: SpendLimit | undefined) => void; label?: string }) {
  const [choice, setChoice] = useState<Choice>(choiceOf(value));
  const [custom, setCustom] = useState(choiceOf(value) === "custom" && value !== null ? String(value) : "");
  const pick = (c: Choice) => {
    setChoice(c);
    if (c === "none") onChange(null);
    else if (c === "custom") onChange(parseLimit(Number(custom)) ?? undefined);
    else onChange(c);
  };
  return (
    <fieldset className="limit-picker">
      <legend>{label}</legend>
      <div className="limit-choices" role="radiogroup" aria-label={label}>
        {LIMIT_PRESETS.map((p) => (
          <button key={p} type="button" role="radio" aria-checked={choice === p} onClick={() => pick(p)}>
            ${p}/day
          </button>
        ))}
        <button type="button" role="radio" aria-checked={choice === "none"} onClick={() => pick("none")}>
          No limit
        </button>
        <button type="button" role="radio" aria-checked={choice === "custom"} onClick={() => pick("custom")}>
          Custom
        </button>
      </div>
      {choice === "custom" && (
        <label className="limit-custom">
          <span>$</span>
          <input
            type="number"
            inputMode="decimal"
            min="0.01"
            max={MAX_LIMIT}
            step="0.01"
            autoFocus
            aria-label="Custom limit in dollars a day"
            value={custom}
            onChange={(e) => {
              setCustom(e.target.value);
              onChange(parseLimit(Number(e.target.value)) ?? undefined);
            }}
          />
          <span>a day</span>
        </label>
      )}
    </fieldset>
  );
}

/**
 * The app's limit and what it spent today: from the account when signed in
 * (its key serves both paths there), else this device's meter.
 */
function useAiSpend(did: string): { limit: SpendLimit; spent: number } | undefined {
  const account = useAccount();
  const [state, setState] = useState<{ limit: SpendLimit; spent: number }>();
  useEffect(() => {
    let live = true;
    const load = async (force = false) => {
      const limit = await limitOf(did);
      const cloud = account.status === "signed-in" ? await loadCloudAi(force) : null;
      const spent = cloud ? (cloud.apps[did]?.spent ?? 0) : await localSpent(did);
      if (live) setState({ limit, spent });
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
  return state;
}

/** App info and Settings: "Today $0.12 of $5/day", and Change. */
export function AiSpendRow({ did, appName }: { did: string; appName: string }) {
  const spend = useAiSpend(did);
  const [editing, setEditing] = useState(false);
  if (!spend) return null;
  return (
    <>
      <li className="ai-spend">
        <span>
          Today <strong>{formatMicros(spend.spent)}</strong>
          <span className="settings-hint">{spend.limit === null ? " · No limit" : ` of ${formatLimit(spend.limit)}`}</span>
        </span>
        <span className="settings-saved">
          <button type="button" className="ghost" onClick={() => setEditing((v) => !v)} aria-expanded={editing}>
            Change limit
          </button>
        </span>
      </li>
      {editing && (
        <li className="ai-spend-edit">
          <LimitEditor
            did={did}
            value={spend.limit}
            label={`${shownName(appName)}'s AI spend limit`}
            onDone={() => setEditing(false)}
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
      className="limit-editor"
      onSubmit={(e) => {
        e.preventDefault();
        if (draft === undefined) return;
        // Signed in, it waits in the outbox until the account takes it; Settings shows it waiting or refused.
        setLimit(did, draft).then(onDone, (err: unknown) => setError(err instanceof Error ? err.message : String(err)));
      }}
    >
      <LimitPicker value={value} onChange={setDraft} label={label} />
      {error && (
        <p className="settings-hint" role="alert">
          {error}
        </p>
      )}
      <div className="permission-actions">
        <button type="button" className="ghost" onClick={onDone}>
          Cancel
        </button>
        <button disabled={draft === undefined}>Save</button>
      </div>
    </form>
  );
}

/** "Draw reached its AI spend limit for today", bottom of the screen, with "Raise limit". */
export function LimitNoticeBar() {
  const [notice, setNotice] = useState<LimitNotice | undefined>(currentLimitNotice);
  const [raising, setRaising] = useState(false);
  useEffect(() => onPrompts(() => setNotice(currentLimitNotice())), []);
  useEffect(() => setRaising(false), [notice?.did]);
  if (!notice) return null;
  return raising ? (
    <RaiseDialog notice={notice} onClose={() => (setRaising(false), dismissLimitNotice())} />
  ) : (
    <div className="ai-limit-notice" role="status">
      <span>{notice.appName} reached its AI spend limit for today.</span>
      <button type="button" className="ghost" onClick={dismissLimitNotice}>
        Dismiss
      </button>
      <button type="button" onClick={() => setRaising(true)}>
        Raise limit
      </button>
    </div>
  );
}

function RaiseDialog({ notice, onClose }: { notice: LimitNotice; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState<SpendLimit>();
  useEffect(() => {
    void limitOf(notice.did).then(setValue);
  }, [notice.did]);
  useEffect(() => {
    if (value !== undefined) ref.current?.showModal();
  }, [value !== undefined]);
  if (value === undefined) return null;
  return (
    <dialog ref={ref} className="app-info permission-prompt" aria-labelledby="raise-title" onClose={onClose}>
      <div className="app-info-head">
        <AppIcon name={notice.appName} icon={notice.icon} appKey={notice.appKey} />
        <h2 id="raise-title">{notice.appName}'s AI spend limit</h2>
      </div>
      <p className="notice">It reached {formatLimit(value)} today. A higher limit lets it keep going; limits reset at midnight UTC.</p>
      <LimitEditor did={notice.did} value={value === null ? null : nextUp(value)} label="New limit" onDone={() => ref.current?.close()} />
    </dialog>
  );
}

/** The next preset above a limit, as the picker's suggestion. */
const nextUp = (limit: number): SpendLimit => LIMIT_PRESETS.find((p) => p > limit) ?? null;
