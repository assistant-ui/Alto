import { Dialog } from "alto-ui/kit";
import { createContext, useContext, useRef, useState, type ReactNode } from "react";

/** Whether the page is disconnected, and only its notice's Try again goes on. */
export const Stopped = createContext(false);

/** A dialog's form: its fields, Cancel, and the main button, which waits for the file's answer. Disconnected meanwhile it steps aside, as it would cover Try again, and is there again if the file refuses. `other`: a second way to do it, beside that one. */
export function FormDialog({ title, about, action, ready, width, onClose, onSubmit, other, children }: { title: string; about?: string; action: string; ready: boolean; width?: number; onClose: () => void; onSubmit: () => Promise<boolean>; other?: { action: string; onSubmit: () => Promise<boolean> }; children: ReactNode }) {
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
