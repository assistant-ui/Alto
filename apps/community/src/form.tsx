import { Dialog, TextField } from "alto-ui/kit";
import { createContext, useContext, useId, useRef, useState, type ComponentProps, type ReactNode } from "react";

/** Whether the page is disconnected, and only its notice's Try again goes on. */
export const Stopped = createContext(false);

// Read-only keeps focus in the text field that submitted the form. Independent actions like restoring a member can still run.
function hold(form: HTMLFormElement) {
  const fields = form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input:not([readonly]), textarea:not([readonly])");
  const choices = form.querySelectorAll<HTMLElement>("button:not([inert], [data-independent]), select:not([inert])");
  for (const field of fields) field.readOnly = true;
  for (const choice of choices) choice.inert = true;
  return () => {
    for (const field of fields) field.readOnly = false;
    for (const choice of choices) choice.inert = false;
  };
}

/** A dialog's form: its fields, Cancel, and the main button, which waits for the file's answer. Disconnected meanwhile it steps aside, as it would cover Try again, and is there again if the file refuses. `other`: a second way to do it, beside that one. */
export function FormDialog({ title, about, action, ready, width, onClose, onSubmit, other, editableWhileSaving, children }: { title: string; about?: string; action: string; ready: boolean; width?: number; onClose: () => void; onSubmit: () => Promise<boolean>; other?: { action: string; onSubmit: () => Promise<boolean> }; editableWhileSaving?: boolean; children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const stopped = useContext(Stopped);
  const id = useRef(`form-${crypto.randomUUID()}`).current;
  function run(submit: () => Promise<boolean>) {
    if (!ready || busy) return;
    setBusy(true);
    void submit()
      .then((ok) => ok && onClose())
      .finally(() => setBusy(false));
  }
  return (
    <Dialog
      open={!(busy && stopped)}
      onOpenChange={(open) => !open && onClose()}
      title={title}
      about={about}
      width={width}
      foot={
        <>
          <button type="button" className="outline-btn" onClick={onClose}>
            Cancel
          </button>
          {other && (
            <button type="button" className="outline-btn" disabled={!ready || busy} onClick={() => run(other.onSubmit)}>
              {other.action}
            </button>
          )}
          <button type="submit" form={id} className="solid-btn" disabled={!ready || busy}>
            {action}
          </button>
        </>
      }
    >
      <form
        ref={(form) => {
          // Live updates can add choices while the save is pending.
          if (form && busy && !editableWhileSaving) return hold(form);
        }}
        id={id}
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          run(onSubmit);
        }}
      >
        {children}
      </form>
    </Dialog>
  );
}

/** A single line with the dialog's label above it. */
export function DialogTextField({ label, ...props }: Omit<ComponentProps<typeof TextField>, "id"> & { label: string }) {
  const id = useId();
  return (
    <div className="panel-named">
      <span><label htmlFor={id}>{label}</label></span>
      <TextField id={id} label={label} autoComplete="off" {...props} />
    </div>
  );
}

export function TagPicker({ tags, picked, onPick, label }: { tags: string[]; picked: string[]; onPick: (tags: string[]) => void; label: string }) {
  if (!tags.length) return null;
  return (
    <div className="post-tags" role="group" aria-label={label}>
      {tags.map((t) => (
        <button key={t} type="button" className="tag" aria-pressed={picked.includes(t)} onClick={() => onPick(picked.includes(t) ? picked.filter((x) => x !== t) : [...picked, t])}>
          {t}
        </button>
      ))}
    </div>
  );
}
