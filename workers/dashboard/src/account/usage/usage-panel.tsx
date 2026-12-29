import { useEffect, useState, type ReactNode, type RefObject } from "react";
import { UsageMeter } from "alto-ui/kit/usage-meter";
import { Popover, PopoverAnchor, PopoverContent } from "alto-ui/popover";
import { amount, type StorageUse } from "../../../../cloud/files/storage/person-storage";
import { formatMicros } from "../../../../../packages/ai/src/limits";
import { openSettings } from "../../shell/settings/open";
import { readUsage, type Usage } from "./use-usage";

const Line = () => <div className="h-px mx-2 my-1 bg-(color:--kit-line)" role="separator" />;

/** What the usage ring shows once it is pressed (usage.tsx), as the kit's UsageRing has it (alto-ui/kit/account.tsx): a bar for each thing with a limit, a line for each without, and where they are managed. */
export function UsagePanel({ anchor, usage, onClose }: { anchor: RefObject<HTMLButtonElement | null>; usage: Usage | undefined; onClose: () => void }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    readUsage(true).catch(() => live && setFailed(true));
    return () => void (live = false);
  }, []);
  const go = (to: () => void) => () => {
    onClose();
    to();
  };
  return (
    <Popover open onOpenChange={(open) => !open && onClose()}>
      <PopoverAnchor virtualRef={anchor as RefObject<HTMLButtonElement>} />
      <PopoverContent
        aria-label="Usage"
        side="top"
        align="end"
        sideOffset={7}
        className="z-30 w-[248px] max-w-[calc(100vw_-_16px)] p-1.5 rounded-lg bg-kit-surface text-ink text-ui leading-ui shadow-kit-menu ring-0 [scrollbar-width:none] motion-reduce:[--tw-animation-duration:0s]"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus({ preventScroll: true });
        }}
        // The ring's own press closes it.
        onInteractOutside={(e) => anchor.current?.contains(e.target as Node) && e.preventDefault()}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          if (!document.activeElement || document.activeElement === document.body) anchor.current?.focus({ preventScroll: true });
        }}
      >
        <p className="m-0 pt-1.5 px-2 pb-1 text-caption leading-caption text-ink-subtle">Your usage</p>
        <Line />
        {usage ? (
          <>
            <Stored label="Storage" use={usage.storage} />
            {!!usage.storage.builds?.used && <Stored label="App builds" use={usage.storage.builds} />}
            {usage.spent !== undefined && <Row label="AI today">{formatMicros(usage.spent)}</Row>}
            {usage.apps.map((a) => (
              <Bar key={a.did} label={`AI in ${a.name}`} used={a.spent} limit={a.limit} left={formatMicros(Math.max(a.limit - a.spent, 0))} />
            ))}
          </>
        ) : (
          <p className="m-0 py-[5px] px-2 text-kit-ink-2" role={failed ? "alert" : undefined}>
            {failed ? "Can't read your usage right now." : <span className="block h-[18px] rounded-full bg-kit-press motion-safe:animate-pulse" aria-label="Reading your usage" />}
          </p>
        )}
        <Line />
        <Act onClick={go(() => openSettings("accounts", "Storage"))}>Manage storage</Act>
        <Act onClick={go(() => openSettings("permissions"))}>AI limits</Act>
      </PopoverContent>
    </Popover>
  );
}

const Stored = ({ label, use }: { label: string; use: StorageUse }) =>
  use.limit === null ? <Row label={label}>{amount(use.used)} used</Row> : <Bar label={label} used={use.used} limit={use.limit} left={amount(Math.max(use.limit - use.used, 0))} />;

const Bar = ({ label, used, limit, left }: { label: string; used: number; limit: number; left: string }) => (
  <div className="py-1.5 px-2">
    <UsageMeter label={label} value={used} max={limit} reading="left" text={`${left} left`} />
  </div>
);

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex justify-between gap-2 py-[5px] px-2">
    <span>{label}</span>
    <span className="tabular-nums">{children}</span>
  </div>
);

const Act = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <button type="button" className="flex items-center w-full h-auto min-h-[28.57px] py-0 px-2 border-0 rounded-[12px] bg-transparent text-ink text-ui leading-ui font-normal text-start cursor-pointer outline-none [&:is(:hover,:focus-visible)]:bg-kit-hover" onClick={onClick}>
    {children}
  </button>
);
