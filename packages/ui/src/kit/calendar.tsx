import { ArrowLeft01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { Calendar as Root, CalendarDay, CalendarGrid, CalendarHeading, CalendarNext, CalendarPrevious, CalendarWeekday, CalendarWeekdays, CalendarWeeks } from "@ui-sdk/react/calendar";
import { Popover, PopoverContent } from "@ui-sdk/react/popover";
import { useRef } from "react";
import { Icon } from "./icons";
import { Tip } from "./tip";
import "./calendar.css";

/** How every month here is laid out. */
export const MONTH = { showOutsideDays: true, fixedWeeks: true, weekdayFormat: "two-letter" } as const;

/** What is in a calendar, the date picker's too. */
export const Month = () => (
  <>
    <div className="calendar-head">
      <Tip label="Previous month">
        <CalendarPrevious className="ib">
          <Icon name={ArrowLeft01Icon} size={16} />
        </CalendarPrevious>
      </Tip>
      <CalendarHeading />
      <Tip label="Next month">
        <CalendarNext className="ib">
          <Icon name={ArrowRight01Icon} size={16} />
        </CalendarNext>
      </Tip>
    </div>
    <CalendarGrid>
      <CalendarWeekdays>{(index) => <CalendarWeekday index={index} />}</CalendarWeekdays>
      <CalendarWeeks>{(cell) => <CalendarDay value={cell.date}>{(day) => <span>{day.label}</span>}</CalendarDay>}</CalendarWeeks>
    </CalendarGrid>
  </>
);

/** A month on the page, to pick a day from, or with `range` the first and last of several. Days are written "2026-10-16". `min` and `max`: the first and last that can be picked. */
export function Calendar({ label, min, max, ...picks }: { label: string; min?: string; max?: string } & (
  | { range?: false; value: string | null; onChange: (value: string | null) => void }
  | { range: true; value: [string, string] | null; onChange: (value: [string, string] | null) => void }
)) {
  const shared = { className: "calendar", "aria-label": label, min, max, ...MONTH };
  return picks.range ? (
    <Root {...shared} mode="range" value={picks.value} onValueChange={(to) => picks.onChange(to as [string, string] | null)}>
      <Month />
    </Root>
  ) : (
    <Root {...shared} mode="single" value={picks.value} onValueChange={(to) => picks.onChange(to as string | null)}>
      <Month />
    </Root>
  );
}

/**
 * A calendar under a day that is on the page, `at`: open while it is given. Picking a day, Escape or a press elsewhere
 * closes it (`onClose`), and the focus goes to `refocus`.
 */
export function CalendarPop({ at, onChange, onClose, refocus }: { at?: { anchor: () => HTMLElement | undefined; day: string }; onChange: (day: string) => void; onClose: () => void; refocus: () => HTMLElement | null }) {
  // As it closes it still shows the day it was on.
  const last = useRef(at);
  if (at) last.current = at;
  // The page can redraw the day between placements. Keep the last position if the day disappears.
  const box = useRef<DOMRect | undefined>(undefined);
  const anchor = {
    getBoundingClientRect() {
      const el = last.current?.anchor();
      if (el) box.current = el.getBoundingClientRect();
      return box.current ?? new DOMRect();
    },
  };
  const content = useRef<HTMLDivElement>(null);
  return (
    <Popover open={!!at} onOpenChange={(open) => !open && onClose()}>
      <PopoverContent ref={content} className="pop calendar-pop" anchor={anchor} align="start" sideOffset={6} aria-label="Pick a date" initialFocus={() => content.current?.querySelector<HTMLElement>("td[tabindex='0']") ?? null} finalFocus={refocus}>
        {/* The day it was on, pressed again, stays: the page has a day there. */}
        <Calendar label="Date" value={last.current?.day ?? null} onChange={(day) => (day && onChange(day), onClose())} />
      </PopoverContent>
    </Popover>
  );
}
