import { Button, cn, Input, Popover, PopoverContent, PopoverTrigger } from "alto-ui";
import { Check, ChevronDown, GitBranch } from "lucide-react";
import { useState } from "react";
import { commitFirst, composing } from "alto-ui/keys";
import { findByName } from "alto-ui/find";
import { showMarks } from "alto-ui/hidden-marks";
import { openView, switchBranch } from "./navigation";
import { branch, branchNames, defaultBranch } from "./state";
import { BADGE, NOTE, POP_ITEM, POP_LABEL, POP_RULE } from "./ui";

/** The branch being shown, and a popover to switch, with a filter (Enter picks the best match, the first; Tab goes down the list). */
export function BranchPicker() {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const list = findByName(branchNames, q, (b) => b);
  const choose = (b: string) => {
    setOpen(false);
    void switchBranch(b);
  };
  return (
    <Popover open={open} onOpenChange={(o) => (setOpen(o), o && setQ(""))}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" title="Switch branches" className="max-w-56">
          <GitBranch />
          <span className="truncate font-mono">{showMarks(branch)}</span>
          <ChevronDown className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent aria-label="Switch branches">
        <p className={POP_LABEL}>Switch branches</p>
        <div className="px-1 pb-1">
          <Input
            autoFocus
            aria-label="Find a branch"
            placeholder="Find a branch"
            spellCheck={false}
            value={q}
            className="h-control"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !composing(e) && !commitFirst(e) && list[0] && choose(list[0])}
          />
        </div>
        <div className="max-h-72 overflow-y-auto">
          {list.map((b) => (
            <button key={b} type="button" className={POP_ITEM} onClick={() => choose(b)}>
              {b === branch ? <Check /> : <span className="size-4 shrink-0" />}
              <span className="truncate font-mono">{showMarks(b)}</span>
              {b === defaultBranch && <span className={cn(BADGE, "ml-auto")}>default</span>}
            </button>
          ))}
          {!list.length && <p className={cn(NOTE, "px-2 py-1.5")}>No branch matches.</p>}
        </div>
        <div className={POP_RULE} />
        <button type="button" className={POP_ITEM} onClick={() => (setOpen(false), openView("branches"))}>
          View all branches
        </button>
      </PopoverContent>
    </Popover>
  );
}
