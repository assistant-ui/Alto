import { CloudOff } from "lucide-react";
import type { SaveError } from "@/engine/store";

/** Why the recording's last save didn't go through, under the record button. */
export function SaveAlert({ error }: { error: SaveError }) {
  return (
    <div role="alert" className="flex w-full max-w-sm items-start gap-3 rounded-xl border bg-background/95 p-3 text-sm shadow-lg backdrop-blur">
      <CloudOff className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
      <p className="min-w-0 flex-1">
        <span className="font-medium">Not saved.</span> {error.message}
        {error.retrying && " Riff keeps trying."}
      </p>
    </div>
  );
}
