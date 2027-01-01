// The calendar: the events of the Google accounts signed in, in the device's time zone, which the header names. Week (the one it opens on), day
// and agenda; a phone, or a narrow page, has day and agenda.
//
// Swipe the grid sideways, or scroll sideways on a trackpad, for the day or week before or after. Press the date for a
// month to jump to. Keys: T today, J/K or ←/→ next and previous, W/D/A the views, N a new event, Delete takes the open one
// off, Esc closes it.
//
// Changing something asks first for an account that may only be read (allow-changes.tsx). With nobody else on an event, a
// change is made at once and can be undone (use-changes.ts). Anything somebody else hears of is asked about once more, and
// so is which of a series is meant (propose(), ask-first.tsx).
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { Add01Icon, Alert02Icon, ArrowLeft01Icon, ArrowRight01Icon, Layers01Icon } from "@hugeicons/core-free-icons";
import { errorText } from "alto-ui/error-text";
import { keep, kept } from "alto-ui/kept";
import { Badge, Bar, Confirm, Icon, IconButton, Item, Line, Menu, Notice, ScrollFade, Segments, Tip } from "alto-ui/kit";
import { Toasts } from "alto-ui/kit/toasts";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ProblemButton } from "../../shared/problem-button";
import type { Answer, CalendarEvent, NewEvent, SignedIn } from "../backend/src/index";
import { isFormatted } from "../shared/words";
import { Agenda } from "./agenda";
import { AllowChanges, signInAgain, useAllowed } from "./allow-changes";
import { AskSend, AskWhich } from "./ask-first";
import { dayOf, dayStart, deviceZone, endMs, eventKey, JOIN_EARLY_MS, keyAction, startMs, stepAnchor, visibleDays, wallInstant, wallMinutes, type CalendarView as View } from "./calendar";
import { DatePicker } from "./date-picker";
import { changeOf, EventForm, timeOf, type Typed } from "./event-form";
import { EventPanel, isInvited } from "./event-panel";
import { dayLabel, Dot, titleOf, zoneName } from "./parts";
import { hearers, inShort, ofSeries, overwrites, sendingOf, whichOf, wordsOf, type Plan } from "./propose";
import { useSwipe } from "./swipe";
import { TimeGrid, type Draft } from "./time-grid";
import { useCalendar, type CalendarInfo } from "./use-calendar";
import { newId, useChanges } from "./use-changes";

const VIEWS: { value: View; label: string; key: string }[] = [
  { value: "week", label: "Week", key: "W" },
  { value: "day", label: "Day", key: "D" },
  { value: "agenda", label: "Agenda", key: "A" },
];

/** The page's width, as it changes (narrow: no week view). */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  useLayoutEffect(() => {
    const el = ref.current!;
    setWidth(el.clientWidth);
    const o = new ResizeObserver(() => setWidth(el.clientWidth));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  return [ref, width] as const;
}

/** How often the calendar looks at the clock (the now line moves on its own: TimeGrid's NowLine). */
const LOOK_MS = 30_000;

/**
 * The time the calendar is drawn at. It looks every LOOK_MS and moves only when that changed something it shows: the day
 * turned, or an event shown started or ended (Agenda's past and live marks, the panel's Join from 15 minutes before).
 */
function useCalendarNow(events: { readonly current: readonly CalendarEvent[] }, zone: string) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => {
      const next = Date.now();
      setNow((was) => {
        const crossed = (at: number) => at > was && at <= next;
        const moved = dayOf(was) !== dayOf(next) || events.current.some((e) => [startMs(e), startMs(e) - JOIN_EARLY_MS, endMs(e)].some(crossed));
        return moved ? next : was;
      });
    }, LOOK_MS);
    return () => clearInterval(t);
  }, [events, zone]);
  return now;
}

const typing = (e: KeyboardEvent) => !!(e.target as Element | null)?.closest?.("input, textarea, select, [contenteditable]");
/** A menu or the month is open over the calendar, and has its own keys. */
const overlaid = () => !!document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"]');

/** The panel's form: a new event, by its own id, or the one that is changed, as the form opened on it, and as it is `now` where it changed meanwhile. `sent`: how a new one was asked for, and in which calendar, where no answer came: it may be there. */
type Writing = { id: string; event?: CalendarEvent; now?: CalendarEvent; sent?: { calendar: CalendarInfo; asked: NewEvent[] } };

export function CalendarView({ worker, accounts, onAccount }: { worker: LiveWorker; accounts: SignedIn[]; onAccount: () => void }) {
  const zone = deviceZone();
  const shownEvents = useRef<readonly CalendarEvent[]>([]);
  const now = useCalendarNow(shownEvents, zone);
  const today = dayOf(now);
  const [rootRef, width] = useWidth();
  const narrow = width < 640;
  const [picked, setPicked] = useState<View>(() => VIEWS.find((v) => v.value === kept("view"))?.value ?? "week");
  // Narrow: the week becomes the day.
  const view: View = narrow && picked === "week" ? "day" : picked;
  const setView = (v: View) => {
    setPicked(v);
    keep("view", v);
  };
  const [anchor, setAnchor] = useState(today);
  // Left open overnight on today, it is on today still.
  const wasToday = useRef(today);
  useEffect(() => {
    const was = wasToday.current;
    wasToday.current = today;
    setAnchor((a) => (a === was ? today : a));
  }, [today]);
  const days = visibleDays(view, anchor);
  const step = (dir: 1 | -1) => setAnchor((a) => stepAnchor(view, a, dir));

  const cal = useCalendar({ worker, accounts, days, zone });
  shownEvents.current = cal.events;
  const shown = cal.calendars.filter(cal.isShown);
  const hues = new Map(cal.calendars.map((c) => [c.key, c.hue]));
  const [open, setOpen] = useState<string | null>(null);
  const selected = open === null ? undefined : cal.events.find((e) => eventKey(e) === open);
  const opener = useRef<HTMLButtonElement>(null);
  const select = (e: CalendarEvent, button: HTMLButtonElement) =>
    leave(() => {
      stopWriting();
      opener.current = button;
      setOpen(eventKey(e));
    });
  useLayoutEffect(() => {
    if (!selected) {
      opener.current?.focus({ preventScroll: true });
      opener.current = null;
    }
  }, [selected]);
  const changes = useChanges(worker, cal);
  const canChange = (e: CalendarEvent) => cal.canChange(e) && !cal.isPending(e);
  /** An account that may only be read, and somebody who wants to change something of it. */
  const [asking, setAsking] = useState<{ address?: string }>();
  // The account can be disconnected meanwhile, in another tab: there is nothing to ask for then.
  if (asking && !accounts.some((a) => a.address === (asking.address ?? a.address))) setAsking(undefined);
  useAllowed(worker, accounts, (good, text, detail) => changes.say({ [good ? "good" : "problem"]: true, text, detail }));

  const [writing, setWriting] = useState<Writing>();
  /** Where what is written is drawn on the grid. */
  const [draft, setDraft] = useState<Draft>();
  const [busy, showBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  /** Of the form as it is now, for whoever asks later than they were drawn: `dirty`, something typed in it isn't saved (never without a form), and `saving`. */
  const dirty = useRef(false);
  const saving = useRef(false);
  const setBusy = (now: boolean) => {
    saving.current = now;
    showBusy(now);
  };
  /** What waits for the person to give up what they typed. */
  const [leaving, setLeaving] = useState<() => void>();
  /** Every way out of a form goes through here, so that nothing typed goes unasked. Those Alto and the browser take are below. */
  const leave = (then: () => void) => void (saving.current || (dirty.current ? setLeaving(() => then) : then()));
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => dirty.current && e.preventDefault();
    addEventListener("beforeunload", warn);
    const off = alto.onRestart(() => (dirty.current ? false : undefined));
    return () => (off(), removeEventListener("beforeunload", warn));
  }, []);
  const onAccounts = () => leave(onAccount);
  /** Asks for an account to be changed from here: that takes the tab to Google. With none there, one is added first. */
  const askToChange = (asking: { address?: string }) => (accounts.length ? leave(() => setAsking(asking)) : onAccounts());
  const signIn = (address: string) =>
    leave(
      () =>
        void signInAgain(worker, address).then(
          // Google's client is gone: the accounts page asks for it.
          (can) => can || onAccounts(),
          (e) => (e instanceof CloudError && e.code === "declined") || changes.say({ problem: true, text: "Couldn’t sign in to Google", detail: errorText(e) }),
        ),
    );
  const stopWriting = () => {
    setLeaving(undefined);
    setWriting(undefined);
    setDraft(undefined);
    setProblem(undefined);
    dirty.current = false;
  };
  const close = () =>
    leave(() => {
      // Back to the event that was being changed.
      if (!writing?.event) setOpen(null);
      stopWriting();
    });

  /** A press on empty grid: it closes what is open, and draws nothing then, but for a new event's form, which goes along. */
  const background = () => {
    if (writing && !writing.event) return false;
    if (!writing && !open) return false;
    close();
    return true;
  };

  const inReach = cal.calendars.filter((c) => c.writes);
  const shownInReach = inReach.filter(cal.isShown);
  const canMake = inReach.length > 0;
  const startNew = (at: Draft) => {
    setDraft(at);
    // The form that is open goes along to where the next one was drawn.
    if (writing && !writing.event) return;
    setOpen(null);
    setProblem(undefined);
    dirty.current = false;
    setWriting({ id: newId() });
  };
  const newNow = () => {
    if (!canMake) return askToChange({});
    const day = days.includes(today) ? today : days[0]!;
    const start = wallInstant(day, day === today ? Math.min(Math.ceil((wallMinutes(Date.now()) + 1) / 30) * 30, 23 * 60) : 9 * 60);
    const at = { start, end: start + 30 * 60_000, allDay: false };
    // A new one's form stays, and its time moves.
    if (writing && !writing.event) startNew(at);
    else leave(() => startNew(at));
  };
  const edit = (e: CalendarEvent) => {
    if (!cal.canChange(e)) return askToChange({ address: cal.calendarOf(e)?.account });
    setProblem(undefined);
    dirty.current = false;
    setWriting({ id: eventKey(e), event: e });
  };

  /** The change that is being asked about: who is told (`ask` "send"), or which of a series ("which"). */
  const [asked, setAsked] = useState<{ plan: Plan; ask: "send" | "which" }>();
  const [askProblem, setAskProblem] = useState<string>();
  const stopAsking = () => {
    setAsked(undefined);
    setAskProblem(undefined);
    // A dragged event goes back; a form keeps its times.
    if (!writing) setDraft(undefined);
  };

  /** Every change starts here: with nobody else to hear of it, and only one it can mean, it is made at once. */
  const propose = (plan: Plan) => {
    if (hearers(plan).length) setAsked({ plan, ask: "send" });
    else if (plan.event.series && !plan.series) setAsked({ plan, ask: "which" });
    else return void carryOut(plan, []);
    const { act, event } = plan;
    if (!writing && act.do === "change" && act.to.time && !act.to.time.allDay) setDraft({ start: Date.parse(act.to.time.start), end: Date.parse(act.to.time.end), allDay: false, title: titleOf(event), hue: hues.get(event.calendar) });
  };
  /** This one of a series, or all of them. */
  const pick = async (all: boolean) => {
    const { plan, ask } = asked!;
    const one = plan.series?.one ?? plan.event;
    const first = plan.single ?? plan;
    if (!all) return ask === "which" ? void carryOut(first, []) : setAsked({ plan: first, ask });
    setBusy(true);
    setAskProblem(undefined);
    const outcome = await changes.seriesOf(plan.calendar, one.series!);
    setBusy(false);
    if ("not" in outcome) return setAskProblem(outcome.text);
    if (!outcome.event) return;
    // The form had this one's notes, not the series' own.
    if (first.act.do === "change" && first.act.to.description !== undefined && isFormatted(outcome.event.description)) return setAskProblem("The notes of the whole series are formatted, so they can’t be changed here. Change them in Google Calendar.");
    const whole: Plan = { ...ofSeries(first, { ...outcome.event, calendar: plan.calendar.key }), single: first };
    // Others may be on the series that aren't on this one.
    if (hearers(whole).length) setAsked({ plan: whole, ask: "send" });
    else void carryOut(whole, []);
  };
  const carryOut = async (plan: Plan, tell: string[]) => {
    const inForm = !!plan.form;
    if (inForm || asked) setBusy(true);
    setProblem(undefined);
    if (plan.act.do === "remove" || (plan.act.do === "answer" && plan.act.off)) setOpen(null);
    // With nobody to ask about, it is drawn where it goes: the question makes way.
    if (!tell.length) stopAsking();
    const { outcome, done } = await changes.carryOut(plan, tell);
    setBusy(false);
    stopAsking();
    if (done) {
      if (inForm) stopWriting();
      return changes.didIt(done);
    }
    if (!("not" in outcome)) return;
    const now = outcome.not === "changed" ? { ...outcome.event, calendar: plan.calendar.key } : undefined;
    if (inForm) {
      // What was typed stays, and goes on what the event is now.
      if (now && !plan.series && writing?.event) setWriting({ ...writing, now });
      // Asked for again in another calendar, there would be two.
      if (outcome.not === "unclear" && plan.act.do === "create" && writing) setWriting({ ...writing, sent: { calendar: plan.calendar, asked: [...plan.act.before, plan.act.make] } });
      if (plan.act.do === "create") return setProblem(outcome.text);
      return setProblem(now ? `${outcome.text} It is now ${inShort(now, zone)}. ${overwrites(plan, now)}Save again to put your changes on it.` : outcome.text);
    }
    // The same once more: a series is read again first, and whoever is on it now is asked about again.
    const again = () => propose(plan.single ?? { ...plan, event: now ?? plan.event });
    const label = outcome.not === "unclear" ? "Try again" : now ? "Do it anyway" : undefined;
    changes.say({ problem: true, text: wordsOf(plan, null)[1], detail: outcome.text, action: label ? { label, run: again } : undefined });
  };

  const move = (e: CalendarEvent, span: { start: number; end: number }) => propose({ calendar: cal.calendarOf(e)!, event: e, act: { do: "change", to: { time: { ...timeOf(span, false), ...(zone && { timeZone: zone }) } } } });
  /** Takes an event off: the person's own is deleted, an invitation declined with it, unless it is already. */
  const remove = (e: CalendarEvent) => {
    const calendar = cal.calendarOf(e);
    if (!calendar) return;
    if (!calendar.writes) return askToChange({ address: calendar.account });
    propose({ calendar, event: e, act: isInvited(e) && e.response !== "declined" ? { do: "answer", answer: "declined", off: true } : { do: "remove" } });
  };
  const answer = (e: CalendarEvent, to: Answer) => {
    const calendar = cal.calendarOf(e)!;
    if (!calendar.writes) return askToChange({ address: calendar.account });
    propose({ calendar, event: e, act: { do: "answer", answer: to, off: false } });
  };
  const save = (typed: Typed) => {
    const event = writing!.event;
    const into = event ? cal.calendarOf(event) : typed.calendar;
    if (!into) {
      const was = cal.calendars.find((c) => c.key === typed.key);
      const [why, first] = !was
        ? ["The account this is for isn’t connected any more", "add it"]
        : cal.signedOut.includes(was.account)
          ? [`Google’s sign-in for ${was.account} has ended`, "sign in again"]
          : [`Calendar may only read ${was.account}`, undefined];
      const way = !event && inReach.length ? "Pick another calendar for it." : `Open Calendar in another tab${first ? `, ${first}` : ""} and let it change events, then save here: what you typed stays.`;
      return setProblem(`${why}, so this isn’t saved. ${way}`);
    }
    const { summary, location, description, time } = typed;
    if (event) {
      const to = changeOf(event, typed, zone);
      if (!Object.keys(to).length) return stopWriting();
      return propose({ calendar: into, event: writing!.now ?? event, form: true, act: { do: "change", to } });
    }
    const calendar = into;
    // Who makes it is no guest of theirs.
    const guests = typed.guests.filter((g) => g !== calendar.account.toLowerCase());
    const make = { id: writing!.id, summary, ...time, guests, ...(zone && { timeZone: zone }), ...(location && { location }), ...(description && { description }) };
    propose({ calendar, event: { id: make.id, calendar: calendar.key, summary, ...time, location: location || undefined, attendees: guests.map((email) => ({ email, response: "none" })) }, form: true, act: { do: "create", make, before: writing!.sent?.asked ?? [] } });
  };

  const onKey = useRef<(e: KeyboardEvent) => void>(undefined);
  onKey.current = (e) => {
    if (e.defaultPrevented || typing(e) || overlaid()) return;
    if (e.key === "Escape") return close();
    const action = keyAction(e, narrow);
    if (!action || (action.kind === "remove" && (writing || !selected || !(selected.mine || isInvited(selected)) || cal.isPending(selected)))) return;
    e.preventDefault();
    if (action.kind === "step") step(action.dir);
    else if (action.kind === "today") setAnchor(today);
    else if (action.kind === "new") newNow();
    else if (action.kind === "remove") remove(selected!);
    else setView(action.view);
  };
  useEffect(() => {
    const listen = (e: KeyboardEvent) => onKey.current!(e);
    document.addEventListener("keydown", listen);
    return () => document.removeEventListener("keydown", listen);
  }, []);

  const first = days[0]!;
  const last = days[days.length - 1]!;
  const label = (day: string, o: Intl.DateTimeFormatOptions) => dayLabel(dayStart(day) + 43_200_000, zone, o);
  const title =
    view === "day"
      ? label(first, { weekday: narrow ? "short" : "long", month: "short", day: "numeric", ...(!narrow && { year: "numeric" }) })
      : first.slice(0, 7) === last.slice(0, 7)
        ? label(first, { month: "long", year: "numeric" })
        : `${label(first, { month: "short" })} – ${label(last, { month: "short", year: "numeric" })}`;

  const gridRef = useRef<HTMLDivElement>(null);
  useSwipe(gridRef, step, view !== "agenda");

  const sending = useMemo(() => (asked?.ask === "send" ? sendingOf(asked.plan, zone) : undefined), [asked, zone]);
  const which = asked?.ask === "which" ? whichOf(asked.plan) : undefined;

  const views = narrow ? VIEWS.filter((v) => v.value !== "week") : VIEWS;
  const zoneLabel = zone ? `Times in ${zone.replace(/_/g, " ")} (this device's zone)` : "Times in this device's time zone";
  return (
    <div ref={rootRef} data-range={`${first}/${last}`} className="cal">
      <div className="cal-main">
        <Bar
          left={
            <>
              <h1 className="is-words">
                <DatePicker title={title} zone={zone} today={today} days={days} onPick={setAnchor} />
              </h1>
              <Tip label={zoneLabel}>
                <span className="cal-zone" aria-label={zoneLabel} tabIndex={0}>
                  <Badge>{zoneName(dayStart(first) + 43_200_000, zone) || "Local"}</Badge>
                </span>
              </Tip>
              {cal.loading && <span className="spin" role="status" aria-label="Loading" />}
              {cal.refreshing && (
                <span className="cal-refresh" role="status">
                  <span className="spin" aria-hidden />
                  <span>Updating…</span>
                </span>
              )}
            </>
          }
          right={
            <>
              <div className="pill">
                <IconButton icon={Add01Icon} label="New event" shortcut="N" onClick={newNow} />
              </div>
              <div className="pill">
                <Tip label="Today" shortcut="T">
                  <button className="tb" onClick={() => setAnchor(today)}>
                    Today
                  </button>
                </Tip>
                <IconButton icon={ArrowLeft01Icon} label="Previous" shortcut="K or ←" onClick={() => step(-1)} />
                <IconButton icon={ArrowRight01Icon} label="Next" shortcut="J or →" onClick={() => step(1)} />
              </div>
              <div className="cal-switch">
                <Tip label={views.map((v) => `${v.label} (${v.key})`).join(" · ")}>
                  <div>
                    <Segments label="View" value={view} options={views} onChange={setView} />
                  </div>
                </Tip>
                <div className="pill">
                  <Menu label="Calendars" align="end" width={288} trigger={<IconButton icon={Layers01Icon} label="Calendars" />}>
                    {accounts.map(({ address }) => (
                      <div key={address} role="group" aria-label={address}>
                        <div className="menu-label cal-account">{address}</div>
                        {cal.signedOut.includes(address) ? <Item onSelect={() => signIn(address)}>Sign in again</Item> : cal.calendars
                          .filter((c) => c.account === address)
                          .map((c) => (
                            <Item key={c.key} checked={cal.isShown(c)} keepOpen media={<Dot hue={c.hue} />} onSelect={() => cal.toggle(c.key, !cal.isShown(c))}>
                              {c.main ? "Main calendar" : c.label}
                            </Item>
                          ))}
                        <Line />
                      </div>
                    ))}
                    <Item onSelect={onAccounts}>Google accounts…</Item>
                  </Menu>
                </div>
              </div>
            </>
          }
        />
        {(shown.length > 1 || cal.signedOut.length > 0) && (
          <ScrollFade x data-legend className="cal-legend">
            {cal.signedOut.map((address) => (
              <Tip key={address} label={`Google’s sign-in for ${address} has ended. Sign in again`}>
                <button className="tb is-ended" aria-label={`Sign in to ${address} again`} onClick={() => signIn(address)}>
                  <Icon name={Alert02Icon} />
                  <span>{address}</span>
                </button>
              </Tip>
            ))}
            {shown.filter((c) => !cal.signedOut.includes(c.account)).map((c) => (
              <Tip key={c.key} label={`Hide ${c.label}${c.main ? "" : ` (${c.account})`}`}>
                <button className="tb" onClick={() => cal.toggle(c.key, false)}>
                  <Dot hue={c.hue} />
                  <span>{c.label}</span>
                </button>
              </Tip>
            ))}
          </ScrollFade>
        )}
        {!accounts.length && (
          <div className="cal-message">
            <Notice tone="problem" title="No Google account is connected any more." action={{ label: "Google accounts", run: onAccounts }} />
          </div>
        )}
        {cal.signedOut.map((address) => (
          <div key={address} className="cal-message">
            <Notice tone="problem" title={`Google’s sign-in for ${address} has ended, so its events aren’t here.`} action={{ label: "Sign in again", run: () => signIn(address) }} />
          </div>
        ))}
        {cal.problem && (
          <div className="cal-message">
            <div className="notice is-problem" role="alert">
              <div className="notice-words">{cal.problem.text}</div>
              <ProblemButton problem={cal.problem} onRetry={cal.refresh} />
            </div>
          </div>
        )}
        {cal.more && <div className="cal-message">Some events aren't shown: there are more than Google hands out at once.</div>}
        <div ref={gridRef} className="cal-content">
          {view === "agenda" ? (
            <Agenda
              days={days}
              zone={zone}
              today={today}
              now={now}
              events={cal.events}
              hues={hues}
              selected={open}
              empty={cal.loading ? "Loading…" : cal.problem || cal.signedOut.length ? "A calendar couldn’t be read." : "Nothing on the calendar for these two weeks."}
              onSelect={select}
            />
          ) : (
            <TimeGrid days={days} zone={zone} today={today} events={cal.events} hues={hues} selected={open} onSelect={select} onBackground={background} canChange={canChange} draft={draft} onDraw={canMake ? startNew : undefined} onMove={move} />
          )}
        </div>
      </div>
      {writing ? (
        <aside aria-label={writing.event ? "Change event" : "New event"}>
          <EventForm
            key={writing.id}
            event={writing.event}
            span={writing.event ? undefined : draft}
            allDay={draft?.allDay}
            zone={zone}
            calendars={writing.event ? undefined : writing.sent ? [writing.sent.calendar] : shownInReach.length ? shownInReach : inReach}
            busy={busy}
            problem={problem}
            onSpan={(span, allDay) => setDraft({ ...span, allDay, ...(writing.event && { title: titleOf(writing.event), hue: hues.get(writing.event.calendar) }) })}
            onDirty={(is) => (dirty.current = is)}
            onSave={save}
            onClose={close}
          />
        </aside>
      ) : selected && (
        <aside aria-label={titleOf(selected)}>
          {/* Close takes the focus for a press alone: a panel that is back after stepping away has no opener. */}
          <EventPanel key={open} event={selected} zone={zone} now={now} calendar={cal.calendars.find((c) => c.key === selected.calendar)} autoFocus={opener.current !== null} busy={cal.isPending(selected)} onEdit={() => edit(selected)} onRemove={() => remove(selected)} onAnswer={(to) => answer(selected, to)} onClose={close} />
        </aside>
      )}
      <AskSend sending={sending} busy={busy} problem={askProblem} onPick={(all) => void pick(all)} onSend={() => void carryOut(asked!.plan, hearers(asked!.plan).map((w) => w.email))} onCancel={stopAsking} />
      <AskWhich title={which?.title} note={askProblem ?? which?.note} busy={busy} onPick={(all) => void pick(all)} onCancel={stopAsking} />
      <AllowChanges worker={worker} accounts={accounts} asking={asking} onClose={() => setAsking(undefined)} />
      <Confirm open={!!leaving} onOpenChange={(open) => !open && setLeaving(undefined)} title="Discard what you typed?" action="Discard" about={leaving} onAction={(then) => (stopWriting(), then?.())}>
        It isn’t saved yet.
      </Confirm>
      <Toasts toasts={changes.toasts} onClose={changes.close} />
    </div>
  );
}
