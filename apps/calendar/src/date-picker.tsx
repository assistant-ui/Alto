// CalendarPop picks one day. Use the same kit month in a Pop to mark the whole view and keep Today within reach.
import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { Calendar } from "@ui-sdk/react/calendar";
import { Icon, Pop } from "alto-ui/kit";
import { MONTH, Month } from "alto-ui/kit/calendar";
import { useRef } from "react";
import { dayStart, WEEK_STARTS_ON, type DayKey } from "./calendar";
import { dayLabel } from "./parts";

export function DatePicker({ title, zone, today, days, onPick }: { title: string; zone: string; today: DayKey; days: DayKey[]; onPick: (day: DayKey) => void }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const month = useRef<HTMLDivElement>(null);
  const first = days[0]!;
  return (
    <Pop
      label="Pick a date"
      align="start"
      className="calendar-pop cal-picker"
      focus={() => month.current?.querySelector<HTMLElement>("td[tabindex='0']") ?? null}
      refocus={() => trigger.current}
      trigger={
        <button ref={trigger} className="pill is-words pill-name" aria-label={`${title}, pick a date`}>
          <span>{title}</span>
          <Icon name={ArrowDown01Icon} />
        </button>
      }
    >
      {(close) => {
        const pick = (day: DayKey) => {
          onPick(day);
          close();
        };
        return (
          <>
            <Calendar
              {...MONTH}
              ref={month}
              className="calendar"
              aria-label="Date"
              today={today}
              weekStartsOn={WEEK_STARTS_ON}
              defaultMonth={(days.includes(today) ? today : first).slice(0, 7)}
              mode="range"
              value={[first, days[days.length - 1]!]}
              onAnchorChange={(day, details) => {
                // A single press moves the view. Its length always comes from the view switch.
                details.cancel();
                if (day) pick(day);
              }}
            >
              <Month />
            </Calendar>
            <button className="tb cal-today" onClick={() => pick(today)}>
              Today, {dayLabel(dayStart(today) + 43_200_000, zone, { weekday: "short", month: "short", day: "numeric" })}
            </button>
          </>
        );
      }}
    </Pop>
  );
}
