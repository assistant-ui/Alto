// What's new (/whats-new): what changed in Alto, a page of the shell's own for everyone. A day is its summary by theme, and
// folded under it every change, by place and time. Older days load as the page is scrolled. A dot marks the days that
// changed since the last visit on this device. "whats-new" is a reserved handle.
import { useEffect, useId, useRef, useState } from "react";
import { Link, useLocation } from "react-router";
import { Fold } from "alto-ui/kit/fold";
import { Button, ghostButton } from "../components/button";
import { Icon } from "../components/icon";
import { alone, errorLine, pageGrows } from "../components/looks";
import { Skeleton, SkeletonReveal } from "../components/skeleton-reveal";
import { dayName, listDays, readDay, WHATS_NEW_PATH, type Day, type DayListed } from "../lib/whats-new";
import { PRODUCT_NAME } from "../name";

/** How many days load at a time. */
const STEP = 3;
/** When this device last had the page open. */
const SEEN = "alto:whats-new-seen";

function lastVisit(): string | null {
  try {
    return localStorage.getItem(SEEN);
  } catch {
    return null;
  }
}

export function WhatsNew() {
  const [index, setIndex] = useState<DayListed[]>();
  const [days, setDays] = useState<Day[]>([]);
  /** How many of the index's days were asked for. */
  const [asked, setAsked] = useState(0);
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(0);
  const [seen] = useState(lastVisit);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let stale = false;
    listDays().then(
      (list) => {
        if (stale) return;
        setIndex(list);
        setAsked((n) => n || STEP);
        try {
          localStorage.setItem(SEEN, new Date().toISOString());
        } catch {
          // Nothing is marked at the next visit.
        }
      },
      () => !stale && setFailed(true),
    );
    return () => void (stale = true);
  }, [again]);

  useEffect(() => {
    if (!index || !asked) return;
    let stale = false;
    const missing = index.slice(0, asked).filter((d) => !days.some((had) => had.day === d.day));
    if (missing.length)
      void Promise.allSettled(missing.map((d) => readDay(d.day))).then((read) => {
        if (stale) return;
        // Each that came shows, also when another didn't. That one waits for Try again.
        const came = read.flatMap((r) => (r.status === "fulfilled" && r.value ? [r.value] : []));
        setDays((had) => [...had, ...came].sort((a, b) => b.day.localeCompare(a.day)));
        setFailed(read.some((r) => r.status === "rejected"));
        // One that was taken back leaves the list. Only then is it a new list, which reads what is missing once more.
        const gone = missing.filter((_, i) => read[i]!.status === "fulfilled" && !(read[i] as PromiseFulfilledResult<Day | null>).value);
        if (gone.length) setIndex(index.filter((d) => !gone.includes(d)));
      });
    return () => void (stale = true);
  }, [index, asked, again]);

  const all = !!index && days.length >= index.length;
  const coming = !index || (!all && days.length < asked);
  useEffect(() => {
    if (coming || all || failed) return;
    // Before the reader gets there: the shell's main is what scrolls.
    const io = new IntersectionObserver((told) => told.some((e) => e.isIntersecting) && setAsked((n) => n + STEP), { root: end.current!.closest("main"), rootMargin: "1500px" });
    io.observe(end.current!);
    return () => io.disconnect();
  }, [coming, all, failed]);

  // A link may name a day (the feed's do, and the menu's): the page loads as far back as that one, and goes to it once it is there, and again as such a link is followed.
  const { hash, key } = useLocation();
  const named = hash.slice(1);
  const at = index ? index.findIndex((d) => d.day === named) : -1;
  useEffect(() => {
    if (at >= 0) setAsked((n) => Math.max(n, at + 1));
  }, [at]);
  const there = days.some((d) => d.day === named);
  useEffect(() => {
    if (there) document.getElementById(named)!.scrollIntoView();
  }, [there, named, key]);

  return (
    <div className={`whats-new ${pageGrows} flex-1 min-w-0 box-border w-full max-w-180 mx-auto pt-12 px-6 pb-[var(--corner-room)] text-body leading-body max-desk:pt-6 max-desk:px-4`}>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="m-0 text-title-lg leading-8 font-medium tracking-[-0.01em]">What's new</h1>
          <p className="mt-1 mx-0 mb-0 text-muted-foreground text-pretty">What changed in {PRODUCT_NAME}, day by day.</p>
        </div>
        <a className={`${ghostButton} text-ui flex-none`} href={`${WHATS_NEW_PATH}/feed.xml`} target="_blank" rel="noopener">
          RSS
        </a>
      </div>
      <div className="mt-10">
        <SkeletonReveal loading={!days.length && !failed && index?.length !== 0} skeleton={<DaySkeleton />}>
          {index?.length === 0 && (
            <div className={alone}>
              <p>Nothing here yet.</p>
            </div>
          )}
          {days.map((d) => (
            <DayEntry key={d.day} of={d} fresh={!!seen && d.updated > seen} />
          ))}
        </SkeletonReveal>
        {failed ? (
          <p className={errorLine} role="alert">
            Couldn't load {days.length ? "some days" : "what's new"}.{" "}
            <button
              type="button"
              className={ghostButton}
              onClick={() => {
                setFailed(false);
                setAgain((n) => n + 1);
              }}
            >
              Try again
            </button>
          </p>
        ) : (
          days.length > 0 && !all && <DaySkeleton />
        )}
        {/* While older days are to come, or failed to: a window's height of room, so that a link's day gets to the top without them. */}
        <div ref={end} className={days.length > 0 && !all ? "min-h-dvh" : ""} />
      </div>
    </div>
  );
}

function DayEntry({ of, fresh }: { of: Day; fresh: boolean }) {
  const [open, setOpen] = useState(false);
  /** Its list is drawn with the first press: a day's can have hundreds of lines, and most stay shut. */
  const [drawn, setDrawn] = useState(false);
  const id = useId();
  return (
    <article id={of.day} className="pb-10 mb-10 border-0 border-b border-solid border-b-border last:border-b-0 last:mb-0 scroll-mt-16" aria-labelledby={`${id}-title`}>
      <p className="m-0 flex items-center gap-2 text-ui leading-ui text-muted-foreground">
        <time dateTime={of.day}>{dayName(of.day)}</time>
        {!of.final && <span>· So far</span>}
        {fresh && <span className="size-1.5 rounded-full bg-kit-blue" role="img" aria-label="New since your last visit" />}
      </p>
      <h2 id={`${id}-title`} className="mt-1 mx-0 mb-0 text-[length:18px] leading-6 font-medium tracking-[-0.01em] text-balance">
        {of.title}
      </h2>
      {of.themes.map((t) => (
        <section key={t.title} className="mt-5">
          <h3 className="m-0 text-body leading-body font-medium">{t.title}</h3>
          <p className="mt-0.5 mx-0 mb-0 text-ink-secondary text-pretty">{t.text}</p>
          {t.link && (
            <Link className="mt-1 inline-flex items-center gap-1 text-ui leading-ui text-muted-foreground no-underline hover:text-foreground" to={t.link.href}>
              {t.link.label}
              <Icon name="arrow-right-01" size={12} />
            </Link>
          )}
        </section>
      ))}
      <Button ghost className="mt-4 -ml-2.5" aria-expanded={open} aria-controls={id} onClick={() => (setDrawn(true), setOpen(!open))}>
        All changes
        <span className={`inline-flex motion-safe:[transition:rotate_220ms_var(--kit-ease)] ${open ? "rotate-180" : ""}`}>
          <Icon name="arrow-down-01" size={14} />
        </span>
      </Button>
      <Fold id={id} open={open}>
        {drawn && of.changes.map((g) => (
          <section key={g.place} className="pt-4">
            <h3 className="m-0 text-ui leading-ui font-medium">{g.place}</h3>
            <ul className="m-0 mt-1 p-0 list-none">
              {g.lines.map((l) => (
                <li key={l.at + l.text} className="flex gap-3 py-0.75 text-ui leading-ui text-ink-secondary">
                  <span className="flex-1 min-w-0 text-pretty wrap-anywhere">{l.text}</span>
                  <time className="flex-none text-muted-foreground tabular-nums">{clock(l.at)}</time>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <p className="mt-4 mx-0 mb-0 text-ui leading-ui text-muted-foreground">
          {of.more > 0 && `And ${of.more} more ${of.more === 1 ? "change" : "changes"} under the hood. `}Times are Pacific.
        </p>
      </Fold>
    </article>
  );
}

/** "16:05" as "4:05 PM". */
const clock = (at: string) => {
  const [h = 0, m] = at.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

/** A day while it is read, in its own shape. */
const DaySkeleton = () => (
  <div className="flex flex-col gap-3 pb-10" aria-hidden>
    <Skeleton width={120} />
    <Skeleton width="60%" height={18} />
    {[72, 88, 64].map((w) => (
      <span key={w} className="flex flex-col gap-2 mt-3">
        <Skeleton width={`${w / 2}%`} />
        <Skeleton width={`${w}%`} />
      </span>
    ))}
  </div>
);
