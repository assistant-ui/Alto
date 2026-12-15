import { useState } from "react";
import { Button } from "./button";
import { cn } from "./cn";
import { copyText } from "./clipboard";

/**
 * A shell line for the person to paste into a terminal (an app's CLI: appos.cliLine), with Copy. The whole line selects
 * on one click, for a frame where the clipboard is refused.
 */
function CommandLine({ line, className }: { line: string; className?: string }) {
  const [copied, setCopied] = useState<"yes" | "no">();
  const copy = () =>
    copyText(line).then(
      () => setCopied("yes"),
      () => setCopied("no"),
    );
  return (
    <div data-slot="command-line" className={cn("flex items-start gap-2 rounded-control border bg-foreground/[0.03] p-2", className)}>
      <code className="min-w-0 flex-1 font-mono text-meta break-all select-all">{line}</code>
      <Button type="button" size="sm" variant="ghost" onClick={() => void copy()} aria-label="Copy the command">
        {copied === "yes" ? "Copied" : copied === "no" ? "Select it and copy" : "Copy"}
      </Button>
    </div>
  );
}

export { CommandLine };
