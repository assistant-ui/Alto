// The one question before a change, where there is something to ask. Before anybody else hears of it (AskSend): what changes,
// who is told, and Send. Of an event that repeats and nobody else is on (AskWhich): this one, or all of them; with guests,
// that is chosen in AskSend, so nobody is ever asked twice. Send takes a click or a tap alone, never a key, and not in its
// first moment, so the second press of a double click on what opened it sends nothing.
import { ArrowRight01Icon, UserGroupIcon } from "@hugeicons/core-free-icons";
import { showMarks } from "alto-ui/hidden-marks";
import { Dialog, Icon, Segments } from "alto-ui/kit";
import { useEffect, useRef, useState } from "react";

const ARM_MS = 400;

/** Whether `asked` has been on screen a moment. Until then a press was meant for what opened it: with other people on it, or another change, it waits again. */
function useArmed(asked: unknown) {
  const [armed, setArmed] = useState<unknown>();
  useEffect(() => {
    const arm = setTimeout(() => setArmed(asked), ARM_MS);
    return () => clearTimeout(arm);
  }, [asked]);
  return !!asked && armed === asked;
}

/** What is about to be sent: what each thing was and will be, and who hears of it. `all`: the whole series, or one of it; left out, it is in none. */
export type Sending = { title: string; what: string; lines: { was?: string; now: string }[]; people: { name?: string; email: string }[]; note?: string; all?: boolean };

const WHICH = [
  { value: "one", label: "Only this one" },
  { value: "all", label: "All of them" },
] as const;

export function AskSend({ sending, busy, problem, onPick, onSend, onCancel }: { sending: Sending | undefined; busy: boolean; problem?: string; onPick: (all: boolean) => void; onSend: () => void; onCancel: () => void }) {
  const armed = useArmed(sending);
  const cancel = useRef<HTMLButtonElement>(null);
  // It stays drawn while the dialog fades out.
  const last = useRef(sending);
  if (sending) last.current = sending;
  const shown = sending ?? last.current;
  const open = !!sending;
  useEffect(() => {
    if (!open) return;
    // A key pressed without looking takes it back.
    const focus = requestAnimationFrame(() => cancel.current?.focus());
    return () => cancelAnimationFrame(focus);
  }, [open]);
  const n = shown?.people.length ?? 0;
  return (
    <Dialog
      open={open}
      onOpenChange={(to) => !to && !busy && armed && onCancel()}
      title={shown?.title ?? ""}
      about={shown?.what}
      foot={
        <>
          <button ref={cancel} type="button" className="outline-btn" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="solid-btn"
            disabled={busy || !armed}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && e.preventDefault()}
            // A key's press has no `detail`.
            onClick={(e) => e.detail > 0 && onSend()}
          >
            {busy ? "One moment…" : n === 1 ? "Send" : `Send to ${n}`}
          </button>
        </>
      }
    >
      <div className="cal-allow">
        {shown?.all !== undefined && <Segments label="Which" value={shown.all ? "all" : "one"} options={[...WHICH]} onChange={(to) => !busy && onPick(to === "all")} />}
        {shown?.lines.map(({ was, now }, i) => (
          <div key={i} className="cal-becomes">
            {was && <s>{was}</s>}
            <span>
              {was && <Icon name={ArrowRight01Icon} size={14} />}
              {now}
            </span>
          </div>
        ))}
        <div className="cal-location">
          <Icon name={UserGroupIcon} />
          <ul aria-label="Who is told">
            {shown?.people.map(({ name, email }) => (
              <li key={email}>
                {name && `${showMarks(name)} `}
                <span className={name && "cal-secondary"}>{showMarks(email)}</span>
              </li>
            ))}
          </ul>
        </div>
        {shown?.note && <p className="cal-hint">{shown.note}</p>}
        {problem && <p className="cal-hint" role="alert">{problem}</p>}
      </div>
    </Dialog>
  );
}

/** `onPick`: the whole series, or this one. */
export function AskWhich({ title, note, busy, onPick, onCancel }: { title: string | undefined; note?: string; busy: boolean; onPick: (all: boolean) => void; onCancel: () => void }) {
  const armed = useArmed(title);
  const last = useRef({ title, note });
  if (title) last.current = { title, note };
  return (
    <Dialog
      open={!!title}
      onOpenChange={(open) => !open && !busy && armed && onCancel()}
      title={last.current.title ?? ""}
      about={last.current.note}
      foot={
        <>
          <button type="button" className="outline-btn" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="outline-btn" disabled={busy} onClick={() => onPick(true)}>
            All of them
          </button>
          <button type="button" className="solid-btn" disabled={busy} onClick={() => onPick(false)}>
            Only this one
          </button>
        </>
      }
    />
  );
}
