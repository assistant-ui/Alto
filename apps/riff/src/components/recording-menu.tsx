import { Download, FilePlus, Menu, Settings, Sparkles, Type } from "lucide-react";
import { appos } from "appos-client";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/**
 * What Riff's session sidebar did, now that recordings are appOS files: a new recording is a new file (it opens in
 * its own tab and shows on Home), and the list, renaming and deleting are appOS's.
 */
export function RecordingMenu({
  onNew,
  onVocabulary,
  onExport,
  canExport,
}: {
  onNew: () => void;
  onVocabulary: () => void;
  onExport: () => void;
  canExport: boolean;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="rounded-full bg-background/80 backdrop-blur" aria-label="Recording menu">
          <Menu />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuItem onSelect={onNew}>
          <FilePlus /> New recording
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onExport} disabled={!canExport}>
          <Download /> Export as image
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onVocabulary}>
          <Type /> Vocabulary
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void appos.openSettings().catch(() => {})}>
          <Settings /> AI &amp; voice settings
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The map can't update: no AI is set up in appOS, or Riff isn't allowed to use it. */
export function AiAlert({ message }: { message: string }) {
  return (
    <div role="alert" className="flex w-full max-w-sm items-start gap-3 rounded-xl border bg-background/95 p-3 text-sm shadow-lg backdrop-blur">
      <Sparkles className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1 space-y-2">
        <p className="font-medium">The map can't update. {message}</p>
        <Button size="sm" variant="outline" onClick={() => void appos.openSettings().catch(() => {})}>
          <Settings /> Open Settings
        </Button>
      </div>
    </div>
  );
}
