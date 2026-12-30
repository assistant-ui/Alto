import { errorText as message } from "alto-ui/error-text";
import { textOf } from "alto-ui/file-text";
import { Confirm, Dialog, keys } from "alto-ui/kit";
import { useRef, useState, type RefObject } from "react";
import { change } from "../shared/edit";
import { MAX_BYTES, newShortcut, readShortcuts, type Shortcut } from "../shared/model";
import type { Report, SendEdit } from "./use-draft";

export type DialogState = {
  dialog?: "help" | "new" | "rename";
  target?: Shortcut;
  removing?: Shortcut;
  name: string;
  picker: RefObject<HTMLInputElement | null>;
  setDialog: (next?: "help" | "new" | "rename") => void;
  setRemoving: (next?: Shortcut) => void;
  setName: (next: string) => void;
  openName: (shortcut?: Shortcut) => void;
  openHelp: () => void;
  openRemove: (shortcut?: Shortcut) => void;
  openImport: () => void;
};

export function useShortcutDialogs(): DialogState {
  const [dialog, setDialog] = useState<"help" | "new" | "rename">();
  const [target, setTarget] = useState<Shortcut>();
  const [removing, setRemoving] = useState<Shortcut>();
  const [name, setName] = useState("");
  const picker = useRef<HTMLInputElement>(null);

  function openName(shortcut?: Shortcut) {
    setTarget(shortcut);
    setName(shortcut?.name ?? "");
    setDialog(shortcut ? "rename" : "new");
  }

  return {
    dialog,
    target,
    removing,
    name,
    picker,
    setDialog,
    setRemoving,
    setName,
    openName,
    openHelp: () => setDialog("help"),
    openRemove: setRemoving,
    openImport: () => picker.current?.click(),
  };
}

export function ShortcutDialogs({
  state,
  editable,
  send,
  append,
  report,
}: {
  state: DialogState;
  editable: boolean;
  send: SendEdit;
  append: (shortcut: Shortcut) => Promise<void>;
  report: Report;
}) {
  const { dialog, target, removing, name, picker, setDialog, setRemoving, setName } = state;

  async function importShortcut(file: File) {
    try {
      // UTF-16, its mark aside, takes at most twice the bytes of UTF-8, which the limit counts.
      const text = file.size > 2 * MAX_BYTES + 2 ? undefined : await textOf(file);
      if (text === undefined || new TextEncoder().encode(text).length > MAX_BYTES) throw new Error("Choose a shortcut under 100 KB.");
      const [imported] = readShortcuts([JSON.parse(text)]);
      await append({ ...imported!, id: crypto.randomUUID() });
    } catch (e) {
      report({ id: Date.now(), text: e instanceof SyntaxError ? "Choose a .shortcut.json file exported by Shortcuts." : message(e), problem: true });
    }
  }

  return (
    <>
      <input
        hidden
        type="file"
        accept=".json"
        aria-label="Import shortcut file"
        ref={picker}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void importShortcut(file);
        }}
      />
      <Dialog
        open={dialog === "new" || dialog === "rename"}
        onOpenChange={(open) => !open && setDialog(undefined)}
        title={target ? "Rename shortcut" : "New shortcut"}
        foot={
          <>
            <button type="button" className="muted-btn" onClick={() => setDialog(undefined)}>
              Cancel
            </button>
            <button type="submit" className="solid-btn" form="name" disabled={!editable || !name.trim()}>
              {target ? "Rename" : "Create"}
            </button>
          </>
        }
      >
        <form
          id="name"
          onSubmit={(e) => {
            e.preventDefault();
            if (!editable || !name.trim()) return;
            if (target) void send(change(target, { name: name.trim() }), { ...target, name: name.trim() });
            else void append(newShortcut(name.trim()));
            setDialog(undefined);
          }}
        >
          <div className="field">
            <input
              aria-label="Shortcut name"
              placeholder="Shortcut name"
              value={name}
              maxLength={80}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
        </form>
      </Dialog>
      <Confirm
        open={!!removing}
        onOpenChange={(open) => !open && setRemoving(undefined)}
        title={"Delete “" + removing?.name + "”?"}
        action="Delete"
        onAction={() => removing && send({ kind: "remove", before: removing })}
      >
        This removes the shortcut and its saved note for everyone on the file.
      </Confirm>
      <Dialog open={dialog === "help"} onOpenChange={(open) => !open && setDialog(undefined)} title="How Shortcuts works">
        <ol className="instructions">
          <li>Type, paste or import a note. Anyone on this file can read it. Turn on Ask each run to use a note without saving it.</li>
          <li>
            Add actions in order. Each one uses the previous result. Only Ask AI sends items to an AI model: the one set up in Alto Settings, at your cost.
          </li>
          <li>Press Run or {keys("mod+enter")}, review the list, then copy or download it. Running never changes another file.</li>
        </ol>
      </Dialog>
    </>
  );
}
