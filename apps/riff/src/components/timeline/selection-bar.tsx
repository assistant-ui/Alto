import { Check, Copy, ImageDown, X } from "lucide-react";
import { Button } from "alto-ui";
import { ErrorLine } from "alto-ui/kit/error-line";

/** Shown in the header while points are selected: copy them as Markdown (also Ctrl/Cmd+C), export them as an image, or clear the selection. */
export function SelectionBar({
  count,
  copied,
  error,
  onCopy,
  onImage,
  onClear,
}: {
  count: number;
  copied: boolean;
  error?: string;
  onCopy: () => void;
  /** Absent in /embed, which has no export. */
  onImage?: () => void;
  onClear: () => void;
}) {
  return (
    <div className="flex h-9 min-w-0 items-center gap-1 rounded-full border bg-background/80 pr-1 pl-3 shadow-sm backdrop-blur">
      {/* A phone's header has room for just the count. */}
      <span
        className="text-sm font-medium whitespace-nowrap tabular-nums"
        title="⌘/Ctrl-click or ⌘/Ctrl-drag to add or take away points; ⌥/Alt-click a point for its whole subject, ⌥/Alt-drag to keep to one lane"
      >
        {count}
        <span className="max-sm:sr-only"> point{count === 1 ? "" : "s"} selected</span>
      </span>
      {error && (
        <ErrorLine className="ml-1 truncate text-xs" title={error}>
          {error}
        </ErrorLine>
      )}
      <Button
        variant="ghost"
        size="sm"
        className="ml-1 rounded-full"
        onClick={onCopy}
        title="Copy as Markdown, with the transcript lines they came from (Ctrl/Cmd+C)"
      >
        {copied ? <Check /> : <Copy />} <span className="max-sm:sr-only">{copied ? "Copied" : "Copy"}</span>
      </Button>
      {onImage && (
        <Button variant="ghost" size="icon-sm" className="rounded-full" onClick={onImage} aria-label="Export as image" title="Export as image">
          <ImageDown />
        </Button>
      )}
      <Button variant="ghost" size="icon-sm" className="rounded-full" onClick={onClear} aria-label="Clear selection" title="Clear selection (Esc)">
        <X />
      </Button>
    </div>
  );
}
