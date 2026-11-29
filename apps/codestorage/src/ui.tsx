// The small pieces CodeStorage's pages share: avatars, times and counts.

function hash(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** A person's initials in a circle tinted by who they are. */
export function Avatar({ name, email, size = 20 }: { name: string; email: string; size?: number }) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const initials = (words.length > 1 ? words[0]![0]! + words[words.length - 1]![0]! : (words[0] ?? email ?? "?").slice(0, 2)).toUpperCase();
  return (
    <span
      aria-hidden
      title={`${name} <${email}>`}
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-[hsl(var(--hue)_62%_89%)] font-semibold tracking-wide text-[hsl(var(--hue)_45%_28%)] select-none dark:bg-[hsl(var(--hue)_28%_24%)] dark:text-[hsl(var(--hue)_70%_84%)]"
      style={{ "--hue": (hash(email.toLowerCase() || name) % 12) * 30, width: size, height: size, fontSize: size * 0.4 } as React.CSSProperties}
    >
      {initials}
    </span>
  );
}

const RELATIVE = typeof Intl !== "undefined" ? new Intl.RelativeTimeFormat("en", { numeric: "auto" }) : undefined;

const UNITS: [Intl.RelativeTimeFormatUnit, number, number][] = [
  ["minute", 60, 3600],
  ["hour", 3600, 86400],
  ["day", 86400, 7 * 86400],
  ["week", 7 * 86400, 30 * 86400],
  ["month", 30 * 86400, 365 * 86400],
  ["year", 365 * 86400, Infinity],
];

/** "3 days ago", "last week", "yesterday": how long ago `ms` was. */
export function ago(ms: number, now = Date.now()): string {
  const s = Math.round((ms - now) / 1000);
  const a = Math.abs(s);
  if (a < 45) return "just now";
  const [unit, size] = UNITS.find(([, , below]) => a < below)!;
  const n = Math.round(s / size) || Math.sign(s) || -1;
  return RELATIVE ? RELATIVE.format(n, unit) : `${Math.abs(n)} ${unit}s ago`;
}

export const fullDate = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** A relative time with the exact one on hover. */
export const When = ({ ms }: { ms: number }) => (
  <time dateTime={new Date(ms).toISOString()} title={fullDate(ms)} className="whitespace-nowrap">
    {ago(ms)}
  </time>
);

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
