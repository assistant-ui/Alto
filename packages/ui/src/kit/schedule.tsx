import type { CSSProperties } from "react";
import { Avatar } from "./avatar";
import { Badge } from "./badge";
import "./schedule.css";

export type ScheduleItem = { at: number; span?: number; title: string; about?: string; state?: string; color?: string };

/** Who does what when, for one day: a row for each person and a column for each time. An item starts in the column `at`, takes `span` of them, and has the `color` of what it is for, or gray. `state`: such as Confirmed. */
export function Schedule({ title, day, times, people }: { title: string; day: string; times: string[]; people: { name: string; image?: string; items: ScheduleItem[] }[] }) {
  return (
    <section className="schedule" aria-label={title}>
      <header>
        <h3>{title}</h3>
        <p>{day}</p>
      </header>
      <div className="schedule-table" tabIndex={0} role="region" aria-label={`${title}, ${day}`}>
        <table>
          <thead>
            <tr>
              <th scope="col">Team</th>
              {times.map((time) => (
                <th key={time} scope="col">
                  {time}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {people.map(({ name, image, items }) => (
              <tr key={name}>
                <th scope="row">
                  <span>
                    <Avatar name={name} image={image} size={28} />
                    {name}
                  </span>
                </th>
                {times.map((time, i) => {
                  const item = items.find((one) => one.at === i);
                  if (!item) return items.some((one) => one.at < i && i < one.at + (one.span ?? 1)) ? null : <td key={time} />;
                  return (
                    <td key={time} colSpan={item.span}>
                      <div className="schedule-item" style={item.color ? ({ "--color": item.color } as CSSProperties) : undefined}>
                        <strong>{item.title}</strong>
                        {item.about && <span>{item.about}</span>}
                        {item.state && <Badge tone="good">{item.state}</Badge>}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
