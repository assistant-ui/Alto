// The small pieces Forge's pages share: avatars, times and counts.
import { ago } from "alto-ui/ago";
import { initials } from "alto-ui/first-letter";
import { showMarks, MARKS_NOTE } from "alto-ui/hidden-marks";
import { Button, cn, PANEL } from "alto-ui";
import { type LucideIcon } from "lucide-react";
import { memo, useState, type ReactNode } from "react";
import { type Commit } from "../shared/history";
import { Boundary } from "alto-ui/boundary";
import { useMinute } from "alto-ui/use-minute";
import { type Status } from "./state";

function hash(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** A person's initials in a circle tinted by who they are. */
export function Avatar({ name, email, size = 20 }: { name: string; email: string; size?: number }) {
  return (
    <span
      aria-hidden
      title={showMarks(`${name} <${email}>`)}
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-[hsl(var(--hue)_62%_89%)] font-semibold tracking-wide text-[hsl(var(--hue)_45%_28%)] select-none dark:bg-[hsl(var(--hue)_28%_24%)] dark:text-[hsl(var(--hue)_70%_84%)]"
      style={{ "--hue": (hash(email.toLowerCase() || name) % 12) * 30, width: size, height: size, fontSize: size * 0.4 } as React.CSSProperties}
    >
      {initials(name.trim() || email)}
    </span>
  );
}

/** Whether a page can say it: a commit's author may have written any number for a time, and the last day a Date has is in the year 275760. */
export const isTime = (ms: number | undefined): ms is number => ms !== undefined && !Number.isNaN(new Date(ms).getTime());
/** A person as a page names them. */
export const whoOf = (a: { name: string; email: string }) => showMarks(a.name || a.email) || "Unknown author";
const UNKNOWN = "unknown date";

export const fullDate = (ms: number | undefined, timeZone?: string) => (isTime(ms) ? new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short", timeZone }) : UNKNOWN);
/** The date of what a clock said (madeThere): the same day for every reader. */
export const dayOf = (ms: number | undefined) => (isTime(ms) ? new Date(ms).toLocaleDateString(undefined, { timeZone: "UTC", year: "numeric", month: "short", day: "numeric" }) : UNKNOWN);

/** How far a clock was from UTC, in minutes, as in "GMT+5:30". */
const zoneOf = (min: number) => {
  const far = Math.abs(min);
  if (!far) return "GMT";
  return `GMT${min < 0 ? "-" : "+"}${Math.floor(far / 60)}${far % 60 ? `:${String(far % 60).padStart(2, "0")}` : ""}`;
};
/** A relative time with the exact one on hover: for a commit, by the clock where it was made (`there`, madeThere), with its zone. */
export function When({ ms, there }: { ms?: number; there?: number }) {
  useMinute();
  if (!isTime(ms)) return <span className="whitespace-nowrap">{UNKNOWN}</span>;
  return (
    <time dateTime={new Date(ms).toISOString()} title={there === undefined ? fullDate(ms) : `${fullDate(there, "UTC")} ${zoneOf((there - ms) / 60_000)}`} className="whitespace-nowrap">
      {ago(ms)}
    </time>
  );
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;

const MARK: Record<Status, string> = { added: "A", modified: "M", deleted: "D" };

// --- The look: boxes, rows and marks, as class strings

export const PAGE = "mx-auto grid w-full max-w-7xl content-start gap-4 px-gutter pt-5 pb-10";
export const NARROW = "mx-auto grid w-full max-w-3xl content-start gap-4 px-gutter pt-5 pb-10";
export const TOOLBAR = "flex flex-wrap items-center gap-2";
export const BOX = cn(PANEL, "overflow-hidden p-0");
export const BOX_HEAD = "flex min-h-subbar flex-wrap items-center gap-2 border-b border-foreground/[0.06] bg-foreground/[0.02] px-4 py-2";
export const BOX_BODY = "p-4";
export const LIST = "divide-y divide-foreground/[0.06]";
export const ITEM = "flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5";
export const ITEM_CLICK = "cursor-pointer hover:bg-foreground/[0.03]";
export const META = "flex flex-wrap items-center gap-1.5 text-meta text-muted-foreground";
export const NOTE = "text-meta text-muted-foreground";
export const PAGE_TITLE = "text-heading";
export const LINK = "rounded-sm text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50";
export const SHA = "font-mono text-meta";
const EMPTY = cn(BOX, "grid justify-items-center gap-2 px-6 py-10 text-center text-muted-foreground");
export const STATUS_TEXT: Record<Status, string> = {
  added: "text-emerald-600 dark:text-emerald-400",
  modified: "text-amber-600 dark:text-amber-400",
  deleted: "text-red-600 dark:text-red-400",
};
export const StatusWord = ({ status }: { status: Status }) => (
  <span className={cn("font-medium", STATUS_TEXT[status])}>{status === "added" ? "Added" : status === "modified" ? "Modified" : "Deleted"}</span>
);
export const STATUS_BADGE: Record<Status, string> = {
  added: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400",
  modified: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  deleted: "bg-red-500/12 text-red-700 dark:text-red-400",
};
export const BADGE = "rounded-full bg-foreground/[0.06] px-2 py-px text-caption font-medium text-muted-foreground";

export const summary = (c: Commit) => showMarks(c.commit.message.trim().split("\n")[0]!) || "(no message)";
export const Grow = () => <span className="flex-1" />;
export const Dot = () => <span aria-hidden>·</span>;

/** A button with only an icon; `label` names it, for screen readers and the tooltip. */
export function IconButton({ icon: Icon, label, onClick, className }: { icon: LucideIcon; label: string; onClick: () => void; className?: string }) {
  return (
    <Button variant="ghost" size="icon-sm" aria-label={label} title={label} onClick={onClick} className={cn("text-muted-foreground hover:text-foreground", className)}>
      <Icon />
    </Button>
  );
}

/** A status: "A", "M" or "D", colored. */
export const Mark = ({ st }: { st: Status }) => (
  <span title={st} className={cn("w-4 shrink-0 text-center font-mono text-meta font-semibold", STATUS_TEXT[st])}>
    {MARK[st]}
  </span>
);

export const Box = ({ head, children, label, className }: { head?: ReactNode; children?: ReactNode; label?: string; className?: string }) => (
  <section aria-label={label} className={cn(BOX, className)}>
    {head && <div className={BOX_HEAD}>{head}</div>}
    {children}
  </section>
);

/** How many rows of a list are drawn at first, and with each press for more: a repository may hold any number of files. */
const ROWS = 1000;
/** Calls `row` where a Boundary round it is in time: one that throws in the list's own drawing takes the list with it. */
const Drawn = memo(({ one, row }: { one: unknown; row: (one: never) => ReactNode }) => row(one as never));
/** `of` as `row` draws each, ROWS at a time; one that can't be drawn says so in its own place. */
export function Rows<T>({ of, name, row, more }: { of: readonly T[]; name: (one: T) => string; row: (one: T) => ReactNode; more: (button: ReactNode) => ReactNode }) {
  const [n, setN] = useState(ROWS);
  const left = of.length - n;
  return (
    <>
      {of.slice(0, n).map((one) => (
        <Boundary key={name(one)} of={one}>
          <Drawn one={one} row={row} />
        </Boundary>
      ))}
      {left > 0 &&
        more(
          <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setN(n + ROWS)}>
            {left > ROWS ? `Show ${ROWS.toLocaleString("en")} more (${left.toLocaleString("en")} left)` : `Show the last ${left.toLocaleString("en")}`}
          </Button>,
        )}
    </>
  );
}

/** Above a text that has hidden direction marks. */
export const Marks = ({ children = MARKS_NOTE }: { children?: string }) => <p className={cn(NOTE, "border-b border-foreground/[0.06] px-4 py-2")}>{children}</p>;

/** A box that says there's nothing here. */
export const Empty = ({ children }: { children: ReactNode }) => <div className={EMPTY}>{children}</div>;

// --- Shared pieces

/** A row in a popover (the branch picker, Clone), drawn as a menu's item is. */
export const POP_ITEM =
  "flex w-full min-h-item items-center gap-1.5 rounded-control px-1.5 py-1 text-left outline-none hover:bg-accent focus-visible:bg-accent [&_svg]:size-4 [&_svg]:shrink-0";
export const POP_LABEL = "px-1.5 py-1 text-meta font-medium text-muted-foreground";
export const POP_RULE = "-mx-1 my-1 h-px bg-border";

export const hint = (t: string) => <p className={cn(BOX_BODY, "text-muted-foreground")}>{t}</p>;
