// Over an app that is only opened, not added (lib/brought.ts): that it isn't on Home, who handed it over and who made it, and
// Add. Closed, it stays closed for that app, and its tab's menu still has Add.
import { addBrought, broughtFrom, broughtName, quietBrought } from "../lib/brought";
import type { AppSummary } from "../lib/apps";
import { say } from "../lib/say";
import { Button, IconButton } from "./Button";

const failed = (e: unknown) => say(e instanceof Error ? e.message : String(e), true);

export function OpenedBar({ app, verifiedId }: { app: AppSummary; verifiedId?: string }) {
  const from = broughtFrom(app, verifiedId);
  return (
    <div className="opened-bar flex-none flex items-center gap-1 h-10 pl-4 pr-1.5 border-b border-line bg-background text-ui leading-ui text-muted-foreground" role="status">
      <span className="flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap" title={from}>
        <span className="text-foreground">{broughtName(app)} isn&apos;t on your Home</span>
        <span className="max-desk:hidden"> · {from}</span>
      </span>
      <Button outlined className="h-7 min-h-0! py-0! px-3! text-ui" onClick={() => void addBrought(app).catch(failed)}>
        Add
      </Button>
      <IconButton size="sm" icon="cancel-01" label="Close" onClick={() => void quietBrought(app).catch(failed)} />
    </div>
  );
}
