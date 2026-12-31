import { useRef, useState } from "react";
import { EMOJI } from "./emoji";
import { Dialog, dialogActions, useHeld } from "./dialog";
import { Icon } from "./icon";
import { failed } from "../shell/panels/say";
import { appFieldError, createAppGrid, nameField, sheetLook } from "./looks";

/**
 * A file's emoji and the rest of its name. The emoji is the start of the name ("🎨 Sketches"), so every place that
 * shows the name shows it, on every host, and nothing new is kept about a file. Only one of Rename's own (EMOJI), which
 * a press there takes off again: any other stays in the name, to be edited there.
 */
const emojiOf = (name: string) => {
  const emoji = EMOJI.find((e) => name.startsWith(`${e} `)) ?? "";
  const rest = name.slice(emoji.length).trim();
  return emoji && rest ? { emoji, name: rest } : { emoji: "", name };
};

/**
 * Rename, for a file, wherever its menu is (a start page's card, the sidebar): the name, and an emoji to start it
 * with, picked under it. The one chosen again takes it off. `onRename`: the new name, when it isn't the one it has. The
 * dialog stays while it can't be given, and says why.
 */
export function RenameDialog({ name, onClose, onRename }: { name: string; onClose: () => void; onRename: (name: string) => Promise<unknown> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [now, setNow] = useState(() => emojiOf(name));
  const [busy, setBusy] = useState(false);
  const held = useHeld(busy);
  const [error, setError] = useState<string>();
  return (
    <Dialog ref={dialog} className={sheetLook} dismissOnBackdrop busy={held} running={busy} onClose={onClose} heading="Rename">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const typed = now.name.trim();
          const next = [now.emoji, typed].filter(Boolean).join(" ");
          if (!typed || busy) return;
          if (next === name) return onClose();
          setBusy(true);
          setError(undefined);
          onRename(next).then(
            () => dialog.current?.open && onClose(),
            (e: unknown) => {
              if (!dialog.current?.open) return failed(e);
              setError(e instanceof Error ? e.message : String(e));
              setBusy(false);
            },
          );
        }}
      >
        <div className="flex items-center gap-2.5">
          <span className="flex-none grid place-items-center size-9 rounded-full bg-muted text-[length:18px] leading-none text-muted-foreground" aria-hidden>
            {now.emoji || <Icon name="file-01" />}
          </span>
          <label className={nameField} data-invalid={error ? "" : undefined}>
            <input type="text" autoFocus aria-label="Name" aria-invalid={!!error} maxLength={110} readOnly={busy} value={now.name} onChange={(e) => (setNow({ ...now, name: e.target.value }), setError(undefined))} onFocus={(e) => e.currentTarget.select()} />
          </label>
        </div>
        {error && (
          <p className={appFieldError} role="alert">
            {error}
          </p>
        )}
        <div className={`${createAppGrid} mt-3`} role="group" aria-label="Emoji">
          {EMOJI.map((e) => (
            <button
              key={e}
              type="button"
              aria-pressed={e === now.emoji}
              onClick={(press) => {
                setNow({ ...now, emoji: e === now.emoji ? "" : e });
                // Back to the name, so Enter renames and doesn't take the emoji off again.
                press.currentTarget.form?.querySelector("input")?.focus();
              }}
            >
              {e}
            </button>
          ))}
        </div>
        <div className={dialogActions}>
          <button type="button" className="ghost" disabled={held} onClick={onClose}>
            Cancel
          </button>
          <button disabled={!now.name.trim() || busy}>Rename</button>
        </div>
      </form>
    </Dialog>
  );
}
