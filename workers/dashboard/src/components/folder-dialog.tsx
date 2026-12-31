import { useRef, useState } from "react";
import type { FolderLook } from "alto-ui/folder";
import { LookFields, LookPicture } from "alto-ui/kit/folder-look";
import { Dialog, dialogActions, useHeld } from "./dialog";
import { field, fieldInput } from "./choice-field";
import { failed } from "../shell/panels/say";
import { sheetLook } from "./looks";

/**
 * A folder's name, color and icon, as Library asks them: of `folder`, or of a new one in the folder named `parent`, or at
 * the top. Over another dialog it doesn't dim the page again. `onSave` makes the change; the dialog stays while it can't be made, and says why.
 * `onClose` gets what `onSave` answered, but once the person closed it, nothing more.
 */
export function FolderDialog<T>({ folder, parent, onClose, onSave }: { folder?: FolderLook & { name: string }; parent?: string; onClose: (saved?: T) => void; onSave: (name: string, look: FolderLook) => Promise<T> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(folder?.name ?? "");
  const [look, setLook] = useState<FolderLook>({ color: folder?.color ?? "", icon: folder?.icon ?? "" });
  const [busy, setBusy] = useState(false);
  const held = useHeld(busy);
  const [error, setError] = useState<string>();
  return (
    <Dialog ref={dialog} className={`${sheetLook} [dialog[open]~&]:backdrop:bg-transparent!`} dismissOnBackdrop busy={held} running={busy} onClose={onClose} heading={folder ? `Edit ${folder.name}` : parent ? `New folder in ${parent}` : "New folder"}>
      <form
        className="grid gap-3.5"
        onSubmit={(e) => {
          e.preventDefault();
          const typed = name.replace(/\s+/g, " ").trim();
          if (!typed || busy) return;
          if (folder && typed === folder.name && look.color === (folder.color ?? "") && look.icon === (folder.icon ?? "")) return onClose();
          setBusy(true);
          setError(undefined);
          onSave(typed, look).then((saved) => dialog.current?.open && onClose(saved), (e: unknown) => {
            if (!dialog.current?.open) return failed(e);
            setError(e instanceof Error ? e.message : String(e));
            setBusy(false);
          });
        }}
      >
        <LookPicture look={look} />
        <label className={`${field} cursor-text`}>
          <input className={fieldInput} type="text" autoFocus aria-label="Name" placeholder="Folder name" maxLength={120} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.currentTarget.select()} />
        </label>
        <LookFields look={look} onChange={setLook} />
        {error && (
          <p className="m-0 text-ui text-danger" role="alert">
            {error}
          </p>
        )}
        <div className={`${dialogActions} mt-1.5!`}>
          <button type="button" className="ghost" disabled={held} onClick={() => onClose()}>
            Cancel
          </button>
          <button disabled={!name.trim() || busy}>{folder ? "Save" : "Create"}</button>
        </div>
      </form>
    </Dialog>
  );
}
