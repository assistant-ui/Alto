import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { UPDATER_MODELS } from "@shared/protocol";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "appos-ui";
import { cn } from "@/lib/utils";

/** Picks the model the live updater runs on for this session; the server switches over at its next update. */
export function ModelPicker({ onPick, value }: { onPick: (model: string) => void; value: string }) {
  // Shown right away; the session's state confirms it once the server has it.
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Picks go out one at a time, in order, so the last one picked is the one the server ends on; a failure only
  // undoes the pick that is still showing, never a later one.
  const chain = useRef<Promise<void>>(Promise.resolve());
  const latest = useRef<string | null>(null);
  // Held until every pick is answered: picking B then back to A would otherwise match A at once and show B in between.
  const [inflight, setInflight] = useState(0);
  const current = pending ?? value;
  useEffect(() => {
    if (inflight === 0 && pending === value) setPending(null);
  }, [inflight, pending, value]);
  const label = UPDATER_MODELS.find((m) => m.id === current)?.label ?? current;

  const pick = (updaterModel: string) => {
    latest.current = updaterModel;
    setPending(updaterModel);
    setError(null);
    const send = () =>
      Promise.resolve()
        .then(() => onPick(updaterModel))
        .catch((error: unknown) => {
          console.warn(error);
          if (latest.current !== updaterModel) return;
          setError(error instanceof Error ? error.message : String(error));
          setPending(null);
        });
    setInflight((n) => n + 1);
    chain.current = chain.current.then(send).finally(() => setInflight((n) => n - 1));
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className={cn("gap-1 text-muted-foreground", error && "text-destructive")} title={error ?? "The model that maps the conversation"}>
          {label}
          <ChevronDown className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="text-xs text-muted-foreground">Model that maps the conversation</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={current} onValueChange={pick}>
          {UPDATER_MODELS.map((model) => (
            <DropdownMenuRadioItem key={model.id} value={model.id} className="flex-col items-start gap-0">
              <span>{model.label}</span>
              <span className="text-xs text-muted-foreground">{model.hint}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
