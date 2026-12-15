import { useEffect, useState } from "react";
import { MAX_VOCABULARY_TERM_LENGTH, MAX_VOCABULARY_TERMS } from "@shared/protocol";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Textarea } from "appos-ui";
import { cn } from "@/lib/utils";

const parse = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);

/**
 * Edits the words the transcriber listens for, one per line. The transcriber cannot learn a voice, but it does take a
 * list of names and jargon to favor; changes apply from the next time listening starts.
 */
export function VocabularyDialog({
  open,
  terms,
  onSave,
  onClose,
}: {
  open: boolean;
  terms: readonly string[];
  onSave: (terms: string[]) => Promise<unknown>;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  /** The list the text started from: another window may save a newer one while this is open. */
  const [base, setBase] = useState<readonly string[]>([]);
  const [state, setState] = useState<{ saving: boolean; error?: string }>({ saving: false });
  useEffect(() => {
    if (open) {
      setText(terms.join("\n"));
      setBase(terms);
      setState({ saving: false });
    }
  }, [open]);
  // Saved elsewhere while open: an untouched text shows the new list; an edited one keeps its edits (save merges them).
  useEffect(() => {
    if (open && terms.join("\n") !== base.join("\n") && text === base.join("\n")) {
      setText(terms.join("\n"));
      setBase(terms);
    }
  }, [terms]);

  const lines = parse(text);
  const tooLong = lines.filter((line) => line.length > MAX_VOCABULARY_TERM_LENGTH);
  const tooMany = lines.length > MAX_VOCABULARY_TERMS;
  const problem = tooMany
    ? `At most ${MAX_VOCABULARY_TERMS} entries. This has ${lines.length}.`
    : tooLong.length > 0
      ? `Each entry can be up to ${MAX_VOCABULARY_TERM_LENGTH} characters: ${tooLong.map((l) => `"${l}"`).join(", ")}.`
      : undefined;

  const save = () => {
    setState({ saving: true });
    // The edits made here onto the list as it is now, so another window's change since the dialog opened stays.
    const removed = new Set(base.filter((t) => !lines.includes(t)));
    const merged = terms.join("\n") === base.join("\n") ? lines : [...terms.filter((t) => !removed.has(t)), ...lines.filter((l) => !base.includes(l) && !terms.includes(l))];
    onSave(merged).then(onClose, (error: unknown) => setState({ saving: false, error: error instanceof Error ? error.message : String(error) }));
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Vocabulary</DialogTitle>
          <DialogDescription>
            Names, products and jargon the transcriber should listen for, one per line. Applies from the next time you start
            listening.
          </DialogDescription>
        </DialogHeader>
        <Textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          rows={10}
          spellCheck={false}
          aria-label="Vocabulary, one entry per line"
          aria-invalid={!!problem}
          className="field-sizing-fixed resize-y font-mono"
        />
        <p className={cn("text-xs text-muted-foreground", (problem || state.error) && "text-destructive")} role={problem || state.error ? "alert" : undefined}>
          {problem ?? state.error ?? `${lines.length} of ${MAX_VOCABULARY_TERMS}`}
        </p>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!!problem || state.saving}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
