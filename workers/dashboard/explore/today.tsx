// The three cards at Explore's top: what Chat can make, what Alto is, and a featured app with a small look at it. A
// press on a card brings its next one. The kit's styles are kept inside .ex-today, as the page around it is drawn in
// another design system's, and named here one by one, as the shell takes none by itself.
import "alto-ui/kit/shared.css?scoped=ex-today";
import "alto-ui/kit.css?scoped=ex-today";
import "alto-ui/kit/motion.css?scoped=ex-today";
import "alto-ui/kit/controls.css?scoped=ex-today";
import "alto-ui/kit/scroll-fade.css?scoped=ex-today";
import "alto-ui/kit/glass.css?scoped=ex-today";
import "alto-ui/kit/critter.css?scoped=ex-today";
import { Add01Icon, ArrowLeft01Icon, ArrowRight01Icon, ArrowRight02Icon, ArrowUp02Icon, SquareLock02Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { Critter } from "alto-ui/kit/critter";
import { Glass } from "alto-ui/kit/glass";
import { IconButton } from "alto-ui/kit/icon-button";
import { Icon } from "alto-ui/kit/icons";
import { Orb } from "alto-ui/kit/orb";
import { ScrollFade } from "alto-ui/kit/scroll-fade";
import { Tip } from "alto-ui/kit/tip";
import { useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactElement, type ReactNode } from "react";
import { newDid } from "../app-moves";
import type { App } from "./app-details";
import { AppIcon } from "./app-icon";
import type { LinkTo } from "./apps";
import picture from "./rainy-day.jpg";
import "./today.css";

type Apps = { apps: App[]; open: (app: App) => void; added: (app: App) => boolean; adding: (app: App) => boolean };

/** In English, as the video at the page's foot is. `day`: today, which the featured app goes by. */
export function Today({ link, day, ...shows }: Apps & { link: LinkTo; day: Date }) {
  const made = useTurns(MADE.length);
  const told = useTurns(ABOUT.length);
  return (
    <Row>
      <MakeYourOwn link={link} turns={made} />
      <WhatIsAlto link={link} turns={told} />
      <Featured day={day} {...shows} />
      {/* The first two again, for what is beside the last one. */}
      <MakeYourOwn link={link} turns={made} copy />
      <WhatIsAlto link={link} turns={told} copy />
    </Row>
  );
}

/** One card at a time, on the page's own edge, and the next pale beside it: a swipe, the buttons or a press on that one brings it in. After the last comes the first again. */
function Row({ children }: { children: ReactNode }) {
  const node = useRef<HTMLElement>(null);
  const [at, setAt] = useState(0);
  const now = useRef(0);
  const scroller = () => node.current!.querySelector<HTMLElement>(".today-row")!;
  const cards = () => [...scroller().querySelectorAll<HTMLElement>(".today-card")];
  /** How far one card is from the next. */
  const pitch = () => cards()[0]!.getBoundingClientRect().width + 16;
  /** How many there are, without the copies. */
  const count = () => cards().filter((card) => !card.inert).length;
  const measure = () => {
    const row = scroller();
    // On the first one's copy, or past it: the same place at the start.
    const round = count() * pitch();
    if (row.scrollLeft >= round - 1) row.scrollLeft -= round;
    now.current = Math.round(row.scrollLeft / pitch());
    setAt(now.current);
  };
  useLayoutEffect(() => {
    // The same card stays up as the page's width changes, and as the store's list comes.
    const keep = () => {
      scroller().scrollLeft = now.current * pitch();
      measure();
    };
    keep();
    const sizes = new ResizeObserver(keep);
    sizes.observe(scroller());
    return () => sizes.disconnect();
  }, []);
  const go = (card: number) => {
    const row = scroller();
    // Pressed again on its way to the first one's copy: it goes on from the first.
    const again = card > count();
    if (again) row.scrollLeft = 0;
    row.scrollTo({ left: (again ? card - count() : card) * pitch(), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  };
  /** A press on the card beside brings it in, and does nothing else. A copy takes no press itself, so it is found by the place. */
  const bring = (event: MouseEvent) => {
    const card = cards().findIndex((one) => {
      const { left, right, top, bottom } = one.getBoundingClientRect();
      return one.contains(event.target as Node) || (event.target instanceof Element && !!event.target.closest(".today-row") && event.clientX > left && event.clientX < right && event.clientY > top && event.clientY < bottom);
    });
    if (card < 0 || card === Math.round(scroller().scrollLeft / pitch())) return;
    event.preventDefault();
    event.stopPropagation();
    go(card);
  };
  return (
    <section ref={node} className="ex-today" aria-label="Today" lang="en" dir="ltr" onClickCapture={bring}>
      <ScrollFade x className="today-row" onScroll={measure}>
        {children}
      </ScrollFade>
      <Glass live className={at > 0 ? "today-step" : "today-step is-off"}>
        <IconButton icon={ArrowLeft01Icon} size={18} label="Previous" onClick={() => go(at - 1)} />
      </Glass>
      <Glass live className="today-step is-next">
        <IconButton icon={ArrowRight01Icon} size={18} label="Next" onClick={() => go(at + 1)} />
      </Glass>
    </section>
  );
}

/** Which of `count` is up, from `first` on, and the one after it. `did`: what someone did in the one that is up, kept here so that a card and its copy show the same. */
type Turns = ReturnType<typeof useTurns>;
function useTurns(count: number, first = 0) {
  const [turns, setTurns] = useState(0);
  const [did, setDid] = useState<string[]>();
  const next = () => {
    setTurns(turns + 1);
    setDid(undefined);
  };
  const turn = first + turns;
  return { turn, at: turn % count, next, did, setDid };
}

/** `says`: more about it, on a card with room for that. `next`: what a press on the card brings. `action`: the button at the foot's end, a `today-open`, and `does`: what its tooltip says. `copy`: it is only looked at. */
function Card({ label, line, says, name, about, icon, next, onNext, does, action, copy, children }: { label: string; line: string; says: string; name: string; about: string; icon?: ReactNode; next: string; onNext: () => void; does: string; action: ReactElement; copy?: boolean | undefined; children: ReactNode }) {
  return (
    <article className="today-card" inert={copy}>
      <button type="button" className="today-press" aria-label={next} onClick={onNext} />
      <div className="today-art">{children}</div>
      <div className="today-words">
        <span>{label}</span>
        <h2 key={line}>{line}</h2>
        <p key={says}>{says}</p>
      </div>
      <footer>
        {icon}
        <div>
          <strong>{name}</strong>
          <small>{about}</small>
        </div>
        <Tip label={does}>{action}</Tip>
      </footer>
    </article>
  );
}

/** What was asked, a word at a time. */
const Words = ({ children }: { children: string }) =>
  children.split(" ").map((word, i) => (
    <span key={i} style={{ "--i": i } as CSSProperties}>{word} </span>
  ));

// --- Featured

/** An app's icon, at a size. */
type Mark = (size: number) => ReactNode;

/** `color`: about the app's own. */
const PICKS = [
  { id: "canvas", line: "Think on a wall with no edges", about: "Boards for two or ten", says: "Notes, arrows and plans on one big board. Bring people in and move things around together.", color: "#7a4fd0", Look: CanvasLook },
  { id: "pages", line: "Write it down before it goes", about: "Written together", says: "Notes, plans and lists on a page. Write by yourself, or with others at the same time.", color: "#2f7fd6", Look: PagesLook },
  { id: "images", line: "Make a good picture better", about: "Make one, or fix yours", says: "Describe the picture you want, or bring one of your own and say what to change.", color: "#8a5cc4", Look: ImagesLook },
  { id: "sheets", line: "Let numbers add themselves up", about: "Tables you share live", says: "Tables that do the sums for you and show everyone the same numbers.", color: "#2f9a52", Look: SheetsLook },
  { id: "design", line: "Try it before it’s built", about: "Screens you can press", says: "Draw the screens, press through them, and pass them around before anyone writes code.", color: "#d6355a", Look: DesignLook },
];

/** Another app each day, of those that are listed. */
function Featured({ day, apps, open, added, adding }: Apps & { day: Date }) {
  const picks = PICKS.flatMap((pick) => {
    const app = apps.find((a) => a.did === newDid(pick.id) && !a.soon);
    return app ? [{ ...pick, app }] : [];
  });
  const { turn, at, next } = useTurns(picks.length || 1, Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()) / 86_400_000);
  if (!picks.length) return null;
  const { app, color, Look, line, about, says } = picks[at]!;
  const mark: Mark = (size) => <AppIcon did={app.did} name={app.name} {...(app.icon && { icon: app.icon })} size={size} />;
  const does = added(app) ? "Open" : "Get";
  return (
    <Card
      label="Featured"
      line={line}
      says={says}
      name={app.name}
      about={about}
      icon={mark(36)}
      next="Another app"
      onNext={next}
      does={does}
      action={
        <button type="button" className="today-open" aria-label={`${does} ${app.name}`} disabled={adding(app)} onClick={() => open(app)}>
          <Icon name={added(app) ? ArrowRight02Icon : Add01Icon} size={18} />
        </button>
      }
    >
      <div key={turn} style={{ "--color": color } as CSSProperties}>
        <Look mark={mark} />
      </div>
    </Card>
  );
}

/**
 * A small look at an app: its window with a file in it, and over its corner what was asked of it, by its `ask` and the app's
 * name after it, if it is asked in the app. Send makes it again, and `onAgain` forgets what was done in it. `front`: something else there, for an app that isn't asked.
 */
function Window({ mark, file, name, ask = "", onAgain, front, children }: { mark: Mark; file: string; name?: string; ask?: string; onAgain?: () => void; front?: ReactNode; children: ReactNode }) {
  const [again, setAgain] = useState(0);
  const make = () => {
    setAgain(again + 1);
    onAgain?.();
  };
  return (
    <>
      <div className="today-ground">
        <div className="today-app">
          <header>
            {mark(14)}
            <span>{file}</span>
            <i>Share</i>
          </header>
          <div key={again}>{children}</div>
        </div>
      </div>
      <div className="today-front">
        {front ?? (
          <>
            <p key={again}>
              <Words>{ask}</Words>
              {name && (
                <b style={{ "--i": ask.split(" ").length } as CSSProperties}>
                  {mark(13)}
                  {name}
                </b>
              )}
            </p>
            <button type="button" aria-label="Make it again" onClick={make}>
              <Icon name={ArrowUp02Icon} size={13} />
            </button>
          </>
        )}
      </div>
    </>
  );
}

function CanvasLook({ mark }: { mark: Mark }) {
  return (
    <Window mark={mark} file="Saturday walk" name="Canvas" ask="Plan our walk to the lake on">
      <div className="today-board">
        <span>Station 10:00</span>
        <span>Lake 11:00</span>
        <span>Picnic 12:30</span>
        <svg viewBox="0 0 220 110" aria-hidden>
          <path d="M66 34C82 24 94 22 111 25m-6-5 6 5-7 4" />
          <path d="M120 54C108 72 96 80 80 84m6-6-6 6 8 2" />
        </svg>
      </div>
    </Window>
  );
}

const PLAN = ["Book the ferry", "Walk the dog", "Pack snacks"];

function PagesLook({ mark }: { mark: Mark }) {
  const [done, setDone] = useState([true, false, false]);
  return (
    <Window mark={mark} file="Weekend away" name="Pages" ask="Write our weekend plan in">
      <div className="today-page">
        <strong>Weekend away</strong>
        {PLAN.map((todo, i) => (
          <button key={todo} type="button" role="checkbox" aria-checked={done[i]} onClick={() => setDone(done.with(i, !done[i]))}>
            <i>{done[i] && <Icon name={Tick02Icon} size={9} />}</i>
            {todo}
          </button>
        ))}
      </div>
    </Window>
  );
}

/** The picture is one of the Images app's own templates. */
function ImagesLook({ mark }: { mark: Mark }) {
  return (
    <Window mark={mark} file="Rainy day" name="Images" ask="Paint a girl and her dog with">
      <img className="today-picture" src={picture} alt="" draggable={false} />
    </Window>
  );
}

const COSTS = [
  { item: "Train", cost: 24 },
  { item: "Picnic", cost: 18 },
];
const dollars = (n: number) => `$${n.toFixed(2)}`;

function SheetsLook({ mark }: { mark: Mark }) {
  const [people, setPeople] = useState(3);
  const total = COSTS.reduce((sum, { cost }) => sum + cost, 0);
  return (
    <Window
      mark={mark}
      file="Trip costs"
      front={
        <label className="today-try">
          <span>Split between</span>
          <output>{people}</output>
          <input type="range" min={1} max={6} value={people} style={{ "--at": (people - 1) / 5 } as CSSProperties} onChange={(e) => setPeople(e.target.valueAsNumber)} />
        </label>
      }
    >
      <table className="today-sheet">
        <thead>
          <tr>
            <th />
            <th>A</th>
            <th>B</th>
            <th>C</th>
          </tr>
        </thead>
        <tbody>
          {[["Item", "Cost", "Each"], ...COSTS.map(({ item, cost }) => [item, dollars(cost), dollars(cost / people)]), ["Total", dollars(total), dollars(total / people)]].map((cells, row) => (
            <tr key={row}>
              <th>{row + 1}</th>
              {cells.map((cell, i) => (
                <td key={i}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Window>
  );
}

function DesignLook({ mark }: { mark: Mark }) {
  return (
    <Window mark={mark} file="Bakery" name="Design" ask="Draw an app for my bakery in">
      <div className="today-boards">
        <div>
          <strong>Warm bread, daily</strong>
          <i />
          <b>Order</b>
        </div>
        <div>
          <strong>Your order</strong>
          <i />
          <i />
          <i />
        </div>
      </div>
    </Window>
  );
}

// --- What is Alto?

/** Each is as the docs' page it opens has it. `art`: the seed of its cover's colors. */
const ABOUT = [
  { line: "A desktop in your browser", about: "Nothing to install", says: "Your apps and your files in one place, on any computer you open it on.", page: "what-is-alto", art: "first light", Shown: Desktop },
  { line: "Apps you can send like files", about: "They open and run", says: "An app in Alto is one file. Send it like you would a photo, and it opens and runs.", page: "send-an-app", art: "Apps you can send like files", Shown: Sent },
  { line: "Work on one file together", about: "You pick who gets in", says: "Open the same file with others and see each change as it happens.", page: "sharing", art: "aurora", Shown: Shared },
  { line: "Ask for help where you work", about: "With your own AI key", says: "Ask Alto sits beside your work. Tell it what you need, and it helps right there.", page: "ask-alto", art: "tide", Shown: Asked },
  { line: "What you make is your file", about: "Private until shared", says: "Everything you make is a file that belongs to you. Keep it, copy it or take it with you.", page: "web-apps-as-files", art: "Images is a new picture app", Shown: Kept },
];

/** For someone who has never heard of it. Read opens the page of the docs that says more. */
function WhatIsAlto({ link, turns: { turn, at, next }, copy }: { link: LinkTo; turns: Turns; copy?: boolean }) {
  const { line, about, says, page, art, Shown } = ABOUT[at]!;
  const mark = (app: string, size: number) => <AppIcon did={newDid(app)} name={app} icon={iconOf(app, link)} size={size} />;
  return (
    <Card copy={copy} label="What is Alto?" line={line} says={says} name="Docs" about={about} icon={mark("docs", 36)} next="Another thing it does" onNext={next} does="Read" action={<a className="today-open" aria-label={`Read “${line}”`} {...link(`/docs/${page}`)}><Icon name={ArrowRight02Icon} size={18} /></a>}>
      <div key={turn} className="today-cover" aria-hidden>
        <Orb seed={art} width={520} height={240} radius={0} speed={0.5} />
        <div>
          <Shown mark={mark} />
        </div>
      </div>
    </Card>
  );
}

/** The icon Alto serves for one of its apps: the Explore app is on another address. */
const iconOf = (app: string, link: LinkTo) => new URL(`/apps/${app}/icon.svg`, new URL(link("/explore").href, location.href)).href;

type Marks = { mark: (app: string, size: number) => ReactNode };

function Desktop({ mark }: Marks) {
  return (
    <div className="today-window">
      <i />
      <p>
        {mark("canvas", 30)}
        {mark("pages", 30)}
        {mark("images", 30)}
        {mark("sheets", 30)}
      </p>
    </div>
  );
}
function Sent({ mark }: Marks) {
  return (
    <>
      <p className="today-chip">{mark("canvas", 26)}Canvas.wbn</p>
      <Critter name="orb" size={56} />
    </>
  );
}
function Shared({ mark }: Marks) {
  return (
    <>
      <Critter name="duo" size={52} />
      <p className="today-chip">{mark("pages", 26)}Weekend trip</p>
      <Critter name="dash" size={52} />
    </>
  );
}
function Asked() {
  return (
    <>
      <Critter name="pip" size={56} />
      <p className="today-chip">I’ll add up the costs</p>
    </>
  );
}
function Kept({ mark }: Marks) {
  return (
    <p className="today-chip">
      {mark("sheets", 26)}
      Budget
      <Icon name={SquareLock02Icon} size={16} />
    </p>
  );
}

// --- Make your own

const MADE = [
  { line: "Ask for a trip budget", ask: "Six of us are going to Lisbon. Split the flat, the food and a day of surfing", file: "Lisbon trip", Made: Budget },
  { line: "Ask for a lunch poll", ask: "We can never agree on lunch. Make a poll with ramen, tacos and pizza", file: "Friday lunch", Made: Poll },
  { line: "Ask for a habit tracker", ask: "I want to read, stretch and walk every day. Make a tracker I can tick", file: "This week", Made: Habits },
];

/** What somebody asks Chat for, and the small app it became. The apps are written ahead, nothing is asked of a model. */
function MakeYourOwn({ link, turns: { turn, at, next, did, setDid }, copy }: { link: LinkTo; turns: Turns; copy?: boolean }) {
  const { line, ask, file, Made } = MADE[at]!;
  const mark: Mark = (size) => <AppIcon did={newDid("chat")} name="Chat" icon={iconOf("chat", link)} size={size} />;
  return (
    <Card
      copy={copy}
      label="Make your own"
      line={line}
      says="Tell Chat what you need in your own words, and it makes a small app you can use right away."
      name="Chat"
      about="Say it, and it’s made"
      icon={mark(36)}
      next="Another thing to make"
      onNext={next}
      does="Open"
      action={<a className="today-open" aria-label="Open Chat" {...link("/chat")}><Icon name={ArrowRight02Icon} size={18} /></a>}
    >
      <div key={turn} className="today-made">
        <Window mark={mark} file={file} ask={ask} onAgain={() => setDid(undefined)}>
          <div className="today-result">
            <Made did={did} setDid={setDid} />
          </div>
        </Window>
      </div>
    </Card>
  );
}

type Does = Pick<Turns, "did" | "setDid">;

/** What six share, in dollars. */
const TRIP = [
  { name: "Flat", cost: 960 },
  { name: "Food", cost: 540 },
  { name: "Surfing", cost: 300 },
];

/** A ring of what it goes on, and what each pays. A press on one of them drops it, or has it back. */
function Budget({ did: off = [], setDid: setOff }: Does) {
  const kept = TRIP.filter(({ name }) => !off.includes(name));
  const total = kept.reduce((sum, { cost }) => sum + cost, 0);
  let from = 0;
  return (
    <>
      <svg className="today-ring" viewBox="0 0 64 64" aria-hidden>
        <circle cx="32" cy="32" r="26" />
        {TRIP.map(({ name, cost }, i) => {
          const share = off.includes(name) ? 0 : (cost / total) * 100;
          const at = from;
          from += share;
          return <circle key={name} cx="32" cy="32" r="26" pathLength={100} strokeDasharray={`${Math.max(0, share - 2)} 100`} strokeDashoffset={-at} style={{ "--much": `${[100, 34, 17][i]}%`, opacity: share ? 1 : 0 } as CSSProperties} />;
        })}
      </svg>
      <div className="today-side">
        <strong aria-live="polite">${total / 6} each</strong>
        <small>${total.toLocaleString("en")} for six</small>
        <div>
          {TRIP.map(({ name }) => (
            <button key={name} type="button" aria-pressed={!off.includes(name)} onClick={() => setOff(off.includes(name) ? off.filter((o) => o !== name) : [...off, name])}>{name}</button>
          ))}
        </div>
      </div>
    </>
  );
}

/** The votes there are before theirs. */
const PLACES = [
  { name: "Ramen", votes: 4 },
  { name: "Tacos", votes: 3 },
  { name: "Pizza", votes: 2 },
];

function Poll({ did: [mine] = [], setDid }: Does) {
  const all = PLACES.reduce((sum, { votes }) => sum + votes, mine ? 1 : 0);
  return (
    <div className="today-poll">
      {PLACES.map(({ name, votes }) => {
        const has = votes + (mine === name ? 1 : 0);
        return (
          <button key={name} type="button" aria-pressed={mine === name} aria-label={`${name}, ${has} votes`} style={{ "--share": has / all } as CSSProperties} onClick={() => setDid(mine === name ? [] : [name])}>
            <span>{name}</span>
            {mine === name && <Icon name={Tick02Icon} size={12} />}
            <b>{has}</b>
          </button>
        );
      })}
    </div>
  );
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const HABITS = ["Read", "Stretch", "Walk"];

/** What was done before theirs, by the habit's and the day's places. */
const DONE = ["0 0", "0 1", "0 2", "1 0", "1 2", "2 1", "2 2"];

function Habits({ did: done = DONE, setDid: setDone }: Does) {
  return (
    <div className="today-habits">
      {HABITS.map((habit, i) => (
        <div key={habit}>
          <span>{habit}</span>
          {DAYS.map((day, j) => {
            const one = `${i} ${j}`;
            const is = done.includes(one);
            return (
              <button key={day} type="button" role="checkbox" aria-checked={is} aria-label={`${habit}, ${day}`} onClick={() => setDone(is ? done.filter((d) => d !== one) : [...done, one])}>
                {is && <Icon name={Tick02Icon} size={10} />}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
