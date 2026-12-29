// The command that installs a component, under it.
import { Copy01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { IconButton } from "alto-ui/kit";
import { useState } from "react";

export const ADD = "npx shadcn@latest add ";

/** Where it is too long its middle goes, never the component's name: `end`. `onCopy` copies it, and answers whether it did. */
export function Command({ start, end, onCopy }: { start: string; end: string; onCopy: () => Promise<boolean> }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!(await onCopy())) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="command">
      <code>
        <span>{start}</span>
        {end}
      </code>
      <IconButton swap icon={copied ? Tick02Icon : Copy01Icon} label={copied ? "Copied" : "Copy command"} onClick={() => void copy()} />
    </div>
  );
}
