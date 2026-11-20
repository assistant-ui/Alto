import { MicOff, Settings, X } from "lucide-react";
import { appos } from "appos-client";
import { Button } from "@/components/ui/button";
import type { TranscriptionStatus } from "@/hooks/use-transcription";

/** Why recording stopped, under the record button; settings problems link to appOS Settings. */
export function RecordingAlert({
  status,
  error,
  needsSettings,
  onRetry,
  onDismiss,
}: {
  status: TranscriptionStatus;
  error: string;
  needsSettings: boolean;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  return (
    <div role="alert" className="flex w-full max-w-sm gap-3 rounded-xl border bg-background/95 p-3 text-sm shadow-lg backdrop-blur">
      <MicOff className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
      <div className="min-w-0 flex-1 space-y-2">
        <p className="font-medium">{error}</p>
        {status === "error" && (
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={onRetry}>
              Try again
            </Button>
            {needsSettings && (
              <Button size="sm" variant="ghost" onClick={() => void appos.openSettings().catch(() => {})}>
                <Settings /> Open Settings
              </Button>
            )}
          </div>
        )}
      </div>
      <Button size="icon-xs" variant="ghost" className="-mt-1 -mr-1" onClick={onDismiss} aria-label="Dismiss">
        <X />
      </Button>
    </div>
  );
}
