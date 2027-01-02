// The apps that are asked for in the app carousel. Each works.
import { PauseIcon, PlayIcon } from "@hugeicons/core-free-icons";
import { Icon } from "alto-ui/kit/icons";
import { NumberPop } from "alto-ui/kit/number-pop";
import { Scrubber } from "alto-ui/kit/scrubber";
import { Segments } from "alto-ui/kit/selection";
import { useEffect, useState, type CSSProperties } from "react";
import { calm } from "./playing";
import "./little-apps.css";

const DAYS: { day: string; items: [string, number][] }[] = [
  { day: "Friday", items: [["Ferry", 84], ["Cabin", 310]] },
  { day: "Saturday", items: [["Boat for the day", 96], ["Dinner at the harbor", 128]] },
  { day: "Sunday", items: [["Long breakfast", 42], ["Ferry home", 84]] },
];

export function Weekend() {
  const [off, setOff] = useState<string[]>([]);
  const total = DAYS.flatMap((d) => d.items).reduce((sum, [name, cost]) => sum + (off.includes(name) ? 0 : cost), 0);
  return (
    <>
      <header>
        <h3>Weekend away</h3>
        <p>
          <NumberPop value={`$${total}`} />
        </p>
      </header>
      <div className="little-weekend">
        {DAYS.map(({ day, items }) => (
          <div key={day}>
            <small>{day}</small>
            {items.map(([name, cost]) => (
              <button key={name} type="button" aria-pressed={!off.includes(name)} onClick={() => setOff(off.includes(name) ? off.filter((o) => o !== name) : [...off, name])}>
                <span>{name}</span>
                <span>${cost}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
    </>
  );
}

const QUIZ = [
  { ask: "Which planet has the longest day?", options: ["Jupiter", "Venus", "Mars"], right: 1 },
  { ask: "How many moons does Mars have?", options: ["None", "One", "Two"], right: 2 },
  { ask: "What is the Sun?", options: ["A star", "A planet", "A comet"], right: 0 },
];

export function Quiz() {
  const [at, setAt] = useState(0);
  const [picked, setPicked] = useState<number>();
  const [score, setScore] = useState(0);
  const one = QUIZ[at];
  useEffect(() => {
    if (picked === undefined) return;
    const next = setTimeout(() => (setPicked(undefined), setAt(at + 1)), 1100);
    return () => clearTimeout(next);
  }, [picked]);
  const pick = (i: number) => {
    if (picked !== undefined) return;
    setPicked(i);
    if (i === one!.right) setScore(score + 1);
  };
  return (
    <>
      <header>
        <h3>Mia’s space quiz</h3>
        <p>
          <NumberPop value={score} />
        </p>
      </header>
      {one ? (
        <div key={at} className="little-quiz">
          <h4>{one.ask}</h4>
          <div>
            {one.options.map((option, i) => {
              const result = picked === undefined ? undefined : i === one.right ? "right" : i === picked ? "wrong" : "other";
              return (
                <button key={option} type="button" data-is={result} aria-label={result === "right" || result === "wrong" ? `${option}, ${result}` : undefined} onClick={() => pick(i)}>
                  {option}
                </button>
              );
            })}
          </div>
          <small>{at + 1} of {QUIZ.length}</small>
        </div>
      ) : (
        <div className="little-quiz">
          <h4>{score === QUIZ.length ? "All right! Happy birthday, Mia." : `${score} of ${QUIZ.length}. Happy birthday, Mia.`}</h4>
          <button type="button" className="little-do" onClick={() => (setAt(0), setScore(0))}>Play again</button>
        </div>
      )}
    </>
  );
}

const EGGS = { soft: { label: "Soft", minutes: 6, yolk: "#ff9d2e" }, middle: { label: "In between", minutes: 8, yolk: "#ffb63d" }, hard: { label: "Hard", minutes: 10, yolk: "#ffdc73" } };

export function Egg() {
  const [kind, setKind] = useState<keyof typeof EGGS>("soft");
  const { minutes, yolk } = EGGS[kind];
  const [left, setLeft] = useState(minutes * 60);
  const [until, setUntil] = useState<number>();
  useEffect(() => {
    if (!until) return;
    const tick = setInterval(() => {
      const left = Math.max(0, Math.round((until - Date.now()) / 1000));
      setLeft(left);
      if (!left) setUntil(undefined);
    }, 200);
    return () => clearInterval(tick);
  }, [until]);
  const start = () => {
    const from = left || minutes * 60;
    setLeft(from);
    setUntil(until ? undefined : Date.now() + from * 1000);
  };
  return (
    <div className="little-egg">
      <svg viewBox="0 0 120 150" aria-hidden style={{ "--yolk": yolk, "--done": 1 - left / (minutes * 60) } as CSSProperties}>
        <path d="M60 6C88 6 112 50 112 88a52 52 0 0 1-104 0C8 50 32 6 60 6z" className="little-egg-white" />
        <path d="M60 6C88 6 112 50 112 88a52 52 0 0 1-104 0C8 50 32 6 60 6z" className="little-egg-line" pathLength={1} />
        <circle cx="60" cy="92" r="24" className="little-egg-yolk" />
      </svg>
      <div>
        <p className="little-egg-left">{left ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : "Ready!"}</p>
        <Segments label="How you like it" value={kind} options={(Object.keys(EGGS) as (keyof typeof EGGS)[]).map((value) => ({ value, label: EGGS[value].label }))} onChange={(to) => (setKind(to), setUntil(undefined), setLeft(EGGS[to].minutes * 60))} />
        <button type="button" className="little-do" onClick={start}>
          <Icon name={until ? PauseIcon : PlayIcon} size={16} />
          {until ? "Pause" : "Start"}
        </button>
      </div>
    </div>
  );
}

/** For each person: how much, and of what. */
const BATTER: [string, (people: number) => string][] = [
  ["Flour", (n) => `${n * 60} g`],
  ["Milk", (n) => `${n * 80} ml`],
  ["Eggs", (n) => `${Math.ceil(n / 2)}`],
  ["Butter", (n) => `${n * 10} g`],
];
/** How far to the side each lies. */
const LIES = [0, 5, -4, 3, -2, 6, -5, 2, -3, 4, -1, 3];

export function Pancakes() {
  const [people, setPeople] = useState(4);
  const top = 206 - people * 14;
  return (
    <>
      <header>
        <h3>Grandma’s pancakes</h3>
      </header>
      <div className="little-pancakes">
        <svg viewBox="0 0 220 230" role="img" aria-label={`${people} pancakes`}>
          <rect x="14" y="220" width="192" height="7" rx="3.5" className="little-pancakes-plate" />
          {LIES.slice(0, people).map((x, i) => (
            <g key={i} className="little-pancake">
              <rect x={34 + x} y={202 - i * 14} width="152" height="18" rx="9" fill="#cf8a43" />
              <rect x={36 + x} y={202 - i * 14} width="148" height="11" rx="5.5" fill="#f2c884" />
            </g>
          ))}
          <g className="little-pancakes-top" style={{ transform: `translate(${LIES[people - 1]}px, ${top}px)` }} fill="#94430f">
            <rect x="58" y="8" width="104" height="8" rx="4" />
            <rect x="66" y="10" width="11" height="24" rx="5.5" />
            <rect x="104" y="10" width="11" height="16" rx="5.5" />
            <rect x="140" y="10" width="11" height="30" rx="5.5" />
            <rect x="93" y="-1" width="32" height="11" rx="3.5" fill="#ffe07a" />
          </g>
        </svg>
        <div>
          <Scrubber label="People" value={people} min={1} max={12} onChange={setPeople} />
          <ul>
            {BATTER.map(([what, much]) => (
              <li key={what}>
                {what}
                <NumberPop value={much(people)} />
              </li>
            ))}
          </ul>
        </div>
      </div>
    </>
  );
}

const WHEEL = ["Ana", "Bo", "Mei", "Me"];

export function Dishes() {
  const [turn, setTurn] = useState(0);
  const [who, setWho] = useState<number>();
  const [spins, setSpins] = useState(false);
  const spin = () => {
    if (spins) return;
    const to = Math.floor(Math.random() * WHEEL.length);
    // Four times around at least, until theirs is at the top, not quite in its middle.
    setTurn(Math.ceil(turn / 360) * 360 + 360 * 5 - (to * 90 + 45) + (Math.random() - 0.5) * 60);
    setWho(to);
    setSpins(true);
  };
  useEffect(() => {
    if (!spins) return;
    const stops = setTimeout(() => setSpins(false), calm() ? 0 : 3200);
    return () => clearTimeout(stops);
  }, [spins]);
  return (
    <div className="little-wheel">
      <button type="button" aria-label="Spin the wheel" onClick={spin}>
        <svg viewBox="-110 -110 220 220" aria-hidden style={{ transform: `rotate(${turn}deg)` }}>
          {WHEEL.map((name, i) => (
            <g key={name} transform={`rotate(${i * 90 + 45})`}>
              <path d="M0 0L-74.25-74.25A105 105 0 0 1 74.25-74.25z" data-wins={(!spins && who === i) || undefined} style={{ "--much": `${[78, 34, 58, 18][i]}%` } as CSSProperties} />
              <text y="-62" textAnchor="middle" data-dark={i % 2 ? undefined : true}>{name}</text>
            </g>
          ))}
          <circle r="13" />
        </svg>
        <i aria-hidden />
      </button>
      <div>
        <p key={spins ? "spins" : who} aria-live="polite">
          {spins ? "Round it goes" : who === undefined ? "Who does the dishes?" : WHEEL[who] === "Me" ? "You do the dishes!" : `${WHEEL[who]} does the dishes!`}
        </p>
        <button type="button" className="little-do" aria-disabled={spins || undefined} onClick={spin}>{who === undefined ? "Spin" : "Spin again"}</button>
      </div>
    </div>
  );
}
