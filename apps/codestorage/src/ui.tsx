// The small pieces Forge's pages share: avatars, times and counts.
import { ago } from "alto-ui/ago";
import { showMarks } from "alto-ui/hidden-marks";

function hash(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** A person's initials in a circle tinted by who they are. */
export function Avatar({ name, email, size = 20 }: { name: string; email: string; size?: number }) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const initials = (words.length > 1 ? words[0]![0]! + words[words.length - 1]![0]! : (words[0] ?? email ?? "?").slice(0, 2)).toUpperCase() || "?";
  return (
    <span
      aria-hidden
      title={showMarks(`${name} <${email}>`)}
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-[hsl(var(--hue)_62%_89%)] font-semibold tracking-wide text-[hsl(var(--hue)_45%_28%)] select-none dark:bg-[hsl(var(--hue)_28%_24%)] dark:text-[hsl(var(--hue)_70%_84%)]"
      style={{ "--hue": (hash(email.toLowerCase() || name) % 12) * 30, width: size, height: size, fontSize: size * 0.4 } as React.CSSProperties}
    >
      {initials}
    </span>
  );
}

/** Whether a page can say it: a commit's author may have written any number for a time, and the last day a Date has is in the year 275760. */
export const isTime = (ms: number | undefined): ms is number => ms !== undefined && !Number.isNaN(new Date(ms).getTime());
/** A person as a page names them. */
export const whoOf = (a: { name: string; email: string }) => showMarks(a.name || a.email) || "Unknown author";
const UNKNOWN = "unknown date";

export const fullDate = (ms: number | undefined) => (isTime(ms) ? new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : UNKNOWN);
export const dayOf = (ms: number | undefined) => (isTime(ms) ? new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : UNKNOWN);

/** A relative time with the exact one on hover. */
export function When({ ms }: { ms?: number }) {
  if (!isTime(ms)) return <span className="whitespace-nowrap">{UNKNOWN}</span>;
  return (
    <time dateTime={new Date(ms).toISOString()} title={fullDate(ms)} className="whitespace-nowrap">
      {ago(ms)}
    </time>
  );
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
