// Floating forms over Lightbox's canvas: the source URL prompt and the comment draft box.
import { Button, cn, Input, Textarea } from "alto-ui";
import { commitFirst, composing } from "alto-ui/keys";
import { ErrorLine } from "alto-ui/kit/error-line";

/** A box over the canvas (the open form, a comment): the canvas leaves its pointer and wheel alone. */
const OVER = "surface cursor-auto rounded-surface p-4 ring-1 ring-foreground/10";

export interface DraftBox {
  n: number;
  left: number;
  top: number;
  where: string;
  problem?: string;
}

export function OpenForm({
  defaultUrl,
  onOpen,
  onCancel,
}: {
  defaultUrl: string;
  onOpen: (typed: string) => void;
  onCancel?: () => void;
}) {
  return (
    <form
      data-over-canvas
      className={cn(OVER, "absolute inset-0 m-auto grid h-fit w-[min(28rem,calc(100%-2rem))] gap-3")}
      onSubmit={(e) => {
        e.preventDefault();
        onOpen((e.currentTarget.elements.namedItem("url") as HTMLInputElement).value);
      }}
    >
      <div className="grid gap-1">
        <h2 className="text-title">Open scenes</h2>
        <p className="text-muted-foreground">
          The URL of a scene source: it serves <code className="inline-code">lightbox.json</code> and the pages it lists.
        </p>
      </div>
      <label className="grid gap-1.5 text-meta text-muted-foreground">
        Source URL
        <Input autoFocus type="url" name="url" defaultValue={defaultUrl} placeholder="https://example.com/scenes/" required className="h-control-lg" />
      </label>
      <div className="flex justify-end gap-1.5">
        {onCancel && (
          <button type="button" className="muted-btn" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button type="submit" className="solid-btn">
          Open
        </button>
      </div>
    </form>
  );
}

export function Draft({ d, sending, onSend, onCancel }: { d: DraftBox; sending: boolean; onSend: (comment: string) => void; onCancel: () => void }) {
  return (
    <form
      data-over-canvas
      className={cn(OVER, "absolute z-10 grid w-80 max-w-[calc(100%-1rem)] gap-2 p-2.5")}
      // Kept inside the canvas when it narrows (Pins opening, a smaller window) after the box was placed.
      style={{ left: `max(8px, min(${d.left}px, 100% - 328px))`, top: `max(8px, min(${d.top}px, 100% - 200px))` }}
      onSubmit={(e) => {
        e.preventDefault();
        onSend((e.currentTarget.elements.namedItem("comment") as HTMLTextAreaElement).value);
      }}
    >
      <p className="text-caption text-muted-foreground">{d.where}</p>
      <Textarea
        name="comment"
        rows={3}
        placeholder="What should change here?"
        aria-label="Comment"
        className="field-sizing-fixed resize-y"
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !composing(e) && !commitFirst(e)) {
            e.preventDefault();
            onSend(e.currentTarget.value);
          }
        }}
      />
      {d.problem && <ErrorLine>{d.problem}</ErrorLine>}
      <div className="flex justify-end gap-1.5">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={sending}>
          Send
        </Button>
      </div>
    </form>
  );
}
