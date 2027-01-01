import { FileUploadIcon, Note01Icon } from "@hugeicons/core-free-icons";
import { Confirm, Icon, Notice, Switch, useDraft, type Toast } from "alto-ui/kit";
import { errorText as message } from "alto-ui/error-text";
import { textOf } from "alto-ui/file-text";
import { useCodeText } from "alto-ui/use-code-text";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { MAX_INPUT } from "../shared/model";
import type { Change, Editor } from "./parameters";

export function tooLong(text: string) {
  return text.length > MAX_INPUT ? (
    <Notice tone="problem" title="Shorten the note to 20,000 characters.">
      Remove {(text.length - MAX_INPUT).toLocaleString("en-US")} more before running.
    </Notice>
  ) : null;
}

export function Source({ shortcut, change, editable, report, typing }: Editor & { report: (toast: Toast) => void }) {
  // The kit schedules the save. Run and export need the exact, untrimmed words before it fires.
  const draft = useDraft(shortcut.input, (_, leaving) => typing.save(leaving));
  const picker = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [remove, setRemove] = useState<Change>();
  const readOnly = !editable || reading;
  // Someone else's change to the note leaves the caret by the words it was at.
  const { area, text, type, forget, ...own } = useCodeText(shortcut.input, readOnly, (input) => typing.type({ input }));
  // Typing given up for somebody else's words leaves Undo nothing to take back in them.
  useEffect(forget, [typing.taken]);
  async function load(file: File) {
    setReading(true);
    try {
      if (!/\.(txt|md|markdown)$/i.test(file.name)) throw new Error("Choose a .txt or .md file.");
      if (file.size > 4 * MAX_INPUT) throw new Error("Choose a note up to 20,000 characters.");
      const text = await textOf(file);
      if (text.length > MAX_INPUT) throw new Error("Choose a note up to 20,000 characters.");
      // The field takes no typing while a file is read.
      flushSync(() => setReading(false));
      const note = area.current;
      // Someone turned on Ask each run meanwhile, or this person may only look now.
      if (!note || note.readOnly) return;
      // As their own typing: Undo then brings the old note back.
      own.onFocus();
      note.setRangeText(text, 0, note.value.length, "end");
      note.dispatchEvent(new InputEvent("input", { bubbles: true }));
    } catch (e) {
      report({ id: Date.now(), text: message(e), problem: true });
    } finally {
      setReading(false);
    }
  }
  return (
    <section className="card block" aria-label="Input">
      <div className="row">
        <Icon name={Note01Icon} />
        <h2>Note</h2>
        {editable && !shortcut.ask && (
          <>
            <input
              ref={picker}
              type="file"
              hidden
              accept=".txt,.md,.markdown"
              aria-label="Import note"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void load(file);
              }}
            />
            <button type="button" className="tb" disabled={reading} onClick={() => picker.current?.click()}>
              <Icon name={FileUploadIcon} />
              {reading ? "Reading…" : "Import"}
            </button>
          </>
        )}
      </div>
      {!shortcut.ask && (
        <div className="field">
          <textarea
            {...own}
            ref={area}
            id="note"
            aria-label="Saved note"
            aria-describedby="note-privacy"
            aria-invalid={shortcut.input.length > MAX_INPUT || undefined}
            readOnly={readOnly}
            value={text}
            onBlur={() => {
              own.onBlur();
              draft.onBlur();
            }}
            onChange={(e) => {
              type(e.target.value);
              draft.onChange(e);
            }}
            placeholder="Type or paste a note…"
          />
        </div>
      )}
      {tooLong(shortcut.input)}
      <div className="privacy">
        <p id="note-privacy" className="hint">
          {shortcut.ask ? "The note you give at each run isn’t saved." : "Anyone on this file can read the note."}
        </p>
        {editable && (
          <label className="panel-switch">
            Ask each run
            <Switch
              label="Ask each run"
              on={!!shortcut.ask}
              onChange={(ask) => {
                if (ask && shortcut.input) setRemove(() => change);
                else change({ ask });
              }}
            />
          </label>
        )}
      </div>
      <Confirm
        open={!!remove}
        onOpenChange={(open) => !open && setRemove(undefined)}
        title="Stop saving the note?"
        action="Remove note"
        onAction={() => remove?.({ ask: true, input: "" })}
      >
        The saved note will be removed for everyone. Shortcuts will ask for a note each time it runs.
      </Confirm>
    </section>
  );
}
