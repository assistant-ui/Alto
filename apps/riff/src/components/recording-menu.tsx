import { Download, FilePlus, Menu, RotateCw, Settings, Sparkles, Type } from "lucide-react";
import { AI_SETUP_ERRORS } from "@/engine/session";
import { appos } from "@assistant-ui/appos";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "appos-ui";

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

/**
 * The map is behind because the updater's runs fail. An AI setup problem (no AI set up, turned off for Riff, over its
 * limit) says so with the way to fix it; anything else says it keeps trying. Either way, Try again runs it now.
 */
export function UpdaterAlert({ failing, onRetry }: { failing: { error: string; errorCode?: string }; onRetry: () => void }) {
  const setup = !!failing.errorCode && AI_SETUP_ERRORS.has(failing.errorCode);
  return (
    <div role="alert" className="flex w-full max-w-sm items-start gap-3 rounded-xl border bg-background/95 p-3 text-sm shadow-lg backdrop-blur">
      <Sparkles className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1 space-y-2">
        <p>
          <span className="font-medium">{setup ? "The map can't update." : "The map is behind."}</span> {failing.error}
          {!setup && " Riff keeps trying, at most five minutes apart."}
        </p>
        <div className="flex flex-wrap gap-2">
          {setup && (
            <Button size="sm" variant="outline" onClick={() => void appos.openSettings().catch(() => {})}>
              <Settings /> Open Settings
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={onRetry}>
            <RotateCw /> Try again
          </Button>
        </div>
      </div>
    </div>
  );
}
