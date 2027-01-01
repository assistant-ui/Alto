// The header's date: pressed, it opens a month to jump to a date. The days on screen are marked, and today is filled.
import { useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "alto-ui";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { addMonths, dayStart, monthGrid, monthOf, type DayKey } from "./calendar";
import { dayLabel } from "./parts";
import { cn } from "alto-ui/cn";

export function DatePicker({ title, zone, today, days, onPick }: { title: string; zone: string; today: DayKey; days: DayKey[]; onPick: (day: DayKey) => void }) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => monthOf(days[0]!));
  const shown = new Set(days);
  const label = (d: DayKey, o: Intl.DateTimeFormatOptions) => dayLabel(dayStart(d, zone) + 43_200_000, zone, o);
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        if (o) setMonth(monthOf(days.includes(today) ? today : days[0]!));
        setOpen(o);
      }}
    >
      <PopoverTrigger asChild>
        <button className="-mx-1 flex min-w-0 items-center gap-1 rounded-md px-1 py-0.5 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring" aria-label={`${title}, pick a date`}>
          <span className="truncate">{title}</span>
          <ChevronDown className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", open && "rotate-180")} />
        </button>
      </PopoverTrigger>
      <PopoverContent aria-label="Pick a date" sideOffset={6} className="w-[272px] p-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="pl-1 text-sm font-semibold">{label(`${month}-15`, { month: "long", year: "numeric" })}</span>
          <div className="flex">
            <button aria-label="Previous month" onClick={() => setMonth((m) => addMonths(m, -1))} className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
              <ChevronLeft className="size-4" />
            </button>
            <button aria-label="Next month" onClick={() => setMonth((m) => addMonths(m, 1))} className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
              <ChevronRight className="size-4" />
            </button>
          </div>
        </div>
        <div className="grid grid-cols-7 text-center text-11 font-medium text-muted-foreground">
          {monthGrid(month).slice(0, 7).map((d) => (
            <div key={d} className="pb-1">
              {label(d, { weekday: "narrow" })}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-y-0.5">
          {monthGrid(month).map((d) => {
            const inMonth = monthOf(d) === month;
            return (
              <button
                key={d}
                data-day={d}
                aria-label={label(d, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}
                aria-current={d === today ? "date" : undefined}
                onClick={() => {
                  onPick(d);
                  setOpen(false);
                }}
                className={cn(
                  "mx-auto flex size-9 items-center justify-center rounded-full text-sm tabular-nums outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                  !inMonth && "text-muted-foreground/60",
                  shown.has(d) && d !== today && "bg-primary/10 font-medium text-foreground",
                  d === today && "bg-primary font-semibold text-primary-foreground hover:bg-primary/90",
                )}
              >
                {Number(d.slice(8))}
              </button>
            );
          })}
        </div>
        <button
          onClick={() => {
            onPick(today);
            setOpen(false);
          }}
          className="mt-2 w-full rounded-md py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          Today, {label(today, { weekday: "short", month: "short", day: "numeric" })}
        </button>
      </PopoverContent>
    </Popover>
  );
}
