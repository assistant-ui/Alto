import { errorText } from "alto-ui/error-text";
import { Dialog, Field, TextField, TooLong } from "alto-ui/kit";
import { useState, type FormEvent } from "react";
import type { Commands, Fact } from "../../shared/collection";
import { MAX_TEXT } from "../shared/application";

/** A new application, by hand. */
export function Add({ commands, onAdded, onClose }: { commands: { act: (...args: Parameters<Commands["act"]>) => Promise<Fact> }; onAdded: (id: string) => void; onClose: () => void }) {
  const [it, setIt] = useState({ name: "", role: "", email: "", text: "" });
  const [request] = useState(() => crypto.randomUUID());
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const field = (name: keyof typeof it) => ({ value: it[name], onChange: (e: { target: { value: string } }) => setIt({ ...it, [name]: e.target.value }) });
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      onAdded((await commands.act("add", null, it, { request })).activity);
      onClose();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Add an application"
      width={440}
      foot={
        <>
          <button type="button" className="outline-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="add" className="solid-btn" disabled={busy || !it.name.trim() || !it.text.trim() || it.text.length > MAX_TEXT}>
            Add
          </button>
        </>
      }
    >
      <form id="add" className="add" onSubmit={(e) => void save(e)}>
        <Field label="Name">
          <TextField autoComplete="off" maxLength={100} {...field("name")} />
        </Field>
        <Field label="Role" optional>
          <TextField autoComplete="off" maxLength={100} {...field("role")} />
        </Field>
        <Field label="Email" optional>
          <TextField autoComplete="off" type="email" maxLength={200} {...field("email")} />
        </Field>
        <Field label="Application" error={error}>
          <label className="field">
            <textarea aria-label="Application" {...field("text")} />
          </label>
          <TooLong length={it.text.length} most={MAX_TEXT} to="add it" />
        </Field>
      </form>
    </Dialog>
  );
}
