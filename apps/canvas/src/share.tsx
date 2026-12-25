// Share, for a board that is not a file in an account: a link that is the board for whoever opens it in Alto (main.tsx
// LinkBoard). The link's board needs no account of anyone; who can open Alto itself is Alto's to say, so the dialog promises no more than that. It says what
// the link does before it is made, then shows it, to copy. Adding people by name and choosing what each may do is
// Alto's own Share sheet, which takes an account: the way to it is here too.
import { copyText } from "alto-ui/clipboard";
import { Dialog, Notice, TextSwap } from "alto-ui/kit";
import { useEffect, useState } from "react";

/** `url`: the board's link, once it has one. `onCreate`: makes it. `onPeople`: opens Alto's Share sheet. */
export function ShareByLink({ open, onOpenChange, url, onCreate, onPeople }: { open: boolean; onOpenChange: (open: boolean) => void; url?: string; onCreate: () => Promise<unknown>; onPeople: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [said, setSaid] = useState<string>();
  useEffect(() => {
    if (!said) return;
    const soon = setTimeout(() => setSaid(undefined), 1500);
    return () => clearTimeout(soon);
  }, [said]);
  const create = () => {
    setBusy(true);
    setProblem(undefined);
    void onCreate()
      .catch((e: unknown) => setProblem(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Share this board"
      about={url ? "Anyone who opens this link in Alto can draw on this board with you, live." : "Make a link, and anyone who opens it in Alto can draw on this board with you, live."}
      foot={
        <>
          <button type="button" className="muted-btn" onClick={onPeople}>
            Add people
          </button>
          {url ? (
            <button type="button" className="solid-btn" onClick={() => void copyText(url).then(() => setSaid("Copied"), () => setSaid("Couldn't copy"))}>
              <TextSwap>{said ?? "Copy link"}</TextSwap>
            </button>
          ) : (
            <button type="button" className="solid-btn" aria-disabled={busy || undefined} onClick={busy ? undefined : create}>
              Create link
            </button>
          )}
        </>
      }
    >
      {url ? (
        <label className="field">
          <input aria-label="Link" readOnly value={url} onFocus={(e) => e.target.select()} />
        </label>
      ) : (
        problem && <Notice tone="problem" title={problem} />
      )}
    </Dialog>
  );
}
