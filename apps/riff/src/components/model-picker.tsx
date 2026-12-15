import { ChevronDown } from "lucide-react";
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

/** Picks the model the live updater runs on for this recording; the next update switches over to it. */
export function ModelPicker({ onPick, value }: { onPick: (model: string) => void; value: string }) {
  const label = UPDATER_MODELS.find((m) => m.id === value)?.label ?? value;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="gap-1 text-muted-foreground" title="The model that maps the conversation">
          {label}
          <ChevronDown className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="text-xs text-muted-foreground">Model that maps the conversation</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={value} onValueChange={onPick}>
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
