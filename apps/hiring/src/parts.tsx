// Small pieces that the list and a candidate's page both draw.
import { Mail, MessageSquare, UserRound } from "lucide-react";
import { shortDay } from "alto-ui/by-day";
import { cn } from "alto-ui/cn";
import { useMinute } from "alto-ui/use-minute";
import type { ReactNode } from "react";
import { hasName, type Candidate, type HiringSettings, type HiringStage } from "../shared/hiring";

export const day = (iso: string) => shortDay(Date.parse(iso));
export function ago(iso: string, now: number) {
  const min = Math.round((now - Date.parse(iso)) / 60_000);
  if (min < 60) return min < 1 ? "just now" : `${min}m ago`;
  const h = Math.round(min / 60);
  return h < 24 ? `${h}h ago` : day(iso);
}

/** A time said relative to now, drawn again each minute. */
export function Minute({ children }: { children: (now: number) => ReactNode }) {
  useMinute();
  return <>{children(Date.now())}</>;
}

/** The agent, as a sentence has it: by its name where the file has one. */
export const agentOf = ({ agent }: HiringSettings) => agent ?? "your agent";
export const first = (words: string, { agent }: HiringSettings) => (agent ? words : words[0]!.toUpperCase() + words.slice(1));

const STAGE_DOT: Record<HiringStage, string> = {
  new: "bg-sky-500",
  screened: "bg-violet-500",
  interviewing: "bg-amber-500",
  offer: "bg-emerald-500",
  rejected: "bg-foreground/25",
  archived: "bg-foreground/15",
};

export function StageDot({ stage, className }: { stage: HiringStage; className?: string }) {
  return <span aria-hidden className={cn("inline-block size-2 shrink-0 rounded-full", STAGE_DOT[stage] ?? "bg-foreground/20", className)} />;
}

export function SourceIcon({ c, className }: { c: Pick<Candidate, "source">; className?: string }) {
  const Icon = c.source === "linkedin" ? UserRound : c.source === "gmail" || c.source === "outlook" ? Mail : MessageSquare;
  return <Icon className={cn("size-3 shrink-0", className)} aria-hidden />;
}

/** One line when their name isn't known (the invite says "Hi," alone). */
export function NameMissing({ c }: { c: Pick<Candidate, "name"> }) {
  if (hasName(c.name)) return null;
  return (
    <span className="text-11 font-medium text-amber-700 dark:text-amber-400" data-hiring-name-missing>
      Name missing
    </span>
  );
}

/** Rows before a list's data arrives: a few quiet placeholders. */
export function LoadingRows() {
  return (
    <div className="flex flex-col gap-1 px-4 py-3" aria-hidden data-loading-rows>
      {[72, 56, 80, 48].map((w) => (
        <div key={w} className="space-y-2 py-2">
          <div className="h-3 rounded-full bg-foreground/[0.07] motion-safe:animate-pulse" style={{ width: `${w}%` }} />
          <div className="h-2.5 w-10/12 rounded-full bg-foreground/[0.05] motion-safe:animate-pulse" />
        </div>
      ))}
    </div>
  );
}
