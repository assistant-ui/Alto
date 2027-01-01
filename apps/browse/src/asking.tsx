import { showMarks } from "alto-ui/hidden-marks";
import { ChoiceField, Confirm, Dialog, ErrorShake } from "alto-ui/kit";
import { useId, useRef, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react";
import { type FolderLook } from "alto-ui/folder";
import { LookFields, LookPicture } from "alto-ui/kit/folder-look";
import { type Say } from "./use-browse-index";

export type NameField =
  | { kind: "plain" }
  | { kind: "folder"; look: FolderLook }
  | { kind: "location"; about: string }
  | { kind: "feed"; about: string; placeholder: string }
  | { kind: "dollars"; about: string; placeholder: string };

/** A question over the page: a name to type, a folder to pick, or a yes before something is gone. */
export type Ask = { n: number } & (
  | { kind: "name"; title: string; value: string; field: NameField; action: string; failing: string; done: (name: string, look?: FolderLook) => Promise<string | undefined> }
  | { kind: "move"; title: string; value: string; draft?: boolean; targets: { value: string; label: string; media: ReactNode }[]; done: (folder: string) => void }
  | { kind: "confirm"; title: string; text: string; action: string; harmless?: true; done: () => unknown }
);

type AskOf<K extends Ask["kind"]> = Extract<Ask, { kind: K }>;

function inputProps(field: NameField): InputHTMLAttributes<HTMLInputElement> {
  switch (field.kind) {
    case "plain":
    case "folder":
      return { "aria-label": "Name", maxLength: 120 };
    case "location":
      return { "aria-label": "Address", placeholder: "home.example.com", inputMode: "url", autoCapitalize: "off", maxLength: 320 };
    case "feed":
      return { "aria-label": "Address", placeholder: field.placeholder, inputMode: "url", autoCapitalize: "off", maxLength: 2048 };
    case "dollars":
      return { "aria-label": "Dollars a day", placeholder: field.placeholder, inputMode: "decimal", autoCapitalize: "off", maxLength: 120 };
  }
}

// --- The questions

function NameDialog({ ask, open, onClose, say }: { ask: AskOf<"name">; open: boolean; onClose: () => void; say: Say }) {
  const form = useId();
  const [name, setName] = useState(ask.value);
  const [look, setLook] = useState(ask.field.kind === "folder" ? ask.field.look : undefined);
  const [error, setError] = useState<string>();
  const [tries, setTries] = useState(0);
  const [busy, setBusy] = useState(false);
  const stillOpen = useRef(open);
  stillOpen.current = open;
  async function submit(e: FormEvent) {
    e.preventDefault();
    const next = name.replace(/\s+/g, " ").trim();
    if (!next || busy) return;
    setBusy(true);
    const problem = await ask.done(next, look);
    setBusy(false);
    if (problem === undefined) return onClose();
    // Closed while it was under way: the dialog has nowhere to say it, the page does.
    if (!stillOpen.current) return say(`${ask.failing} ${problem}`, true);
    // The name stays, with why it wasn't taken.
    setError(problem);
    setTries((n) => n + 1);
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => next || onClose()}
      title={showMarks(ask.title)}
      foot={
        <>
          <button type="button" className="outline-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={form} className="solid-btn" disabled={!name.trim() || busy}>
            {ask.action}
          </button>
        </>
      }
    >
      <form id={form} className="ask" noValidate onSubmit={submit}>
        {look && <LookPicture look={look} />}
        {"about" in ask.field && <p>{ask.field.about}</p>}
        <ErrorShake error={error} tries={tries}>
          <label className="field">
            <input {...inputProps(ask.field)} aria-invalid={!!error} autoComplete="off" spellCheck={false} value={name} onChange={(e) => (setName(e.target.value), setError(undefined))} onFocus={(e) => e.target.select()} />
          </label>
        </ErrorShake>
        {look && <LookFields look={look} onChange={setLook} />}
      </form>
    </Dialog>
  );
}

function MoveDialog({ ask, open, onClose }: { ask: AskOf<"move">; open: boolean; onClose: () => void }) {
  const [to, setTo] = useState(ask.value);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => next || onClose()}
      title={showMarks(ask.title)}
      foot={
        <>
          <button type="button" className="outline-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="solid-btn" disabled={to === ask.value && !ask.draft} onClick={() => (onClose(), ask.done(to))}>
            Move
          </button>
        </>
      }
    >
      <ChoiceField label="Move to" value={to} options={ask.targets} onChange={setTo} />
    </Dialog>
  );
}

export function Asking({ ask, onClose, say }: { ask: Ask | undefined; onClose: () => void; say: Say }) {
  // What it asked last stays in it while it closes.
  const [last, setLast] = useState(ask);
  if (ask && ask !== last) setLast(ask);
  const shown = ask ?? last;
  const of = <K extends Ask["kind"]>(kind: K) => (shown?.kind === kind ? (shown as AskOf<K>) : undefined);
  const name = of("name");
  const move = of("move");
  const confirm = of("confirm");
  return (
    <>
      {name && <NameDialog key={name.n} ask={name} open={ask === name} onClose={onClose} say={say} />}
      {move && <MoveDialog key={move.n} ask={move} open={ask === move} onClose={onClose} />}
      {confirm && (
        <Confirm key={confirm.n} open={ask === confirm} onOpenChange={(next) => next || onClose()} title={showMarks(confirm.title)} action={confirm.action} harmless={confirm.harmless} onAction={confirm.done}>
          {showMarks(confirm.text)}
        </Confirm>
      )}
    </>
  );
}
