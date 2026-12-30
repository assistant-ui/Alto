// Split: who paid for what, and who owes whom.
import { ArrowRight02Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { Avatar } from "alto-ui/kit/avatar";
import { IconButton } from "alto-ui/kit/icon-button";
import { Icon } from "alto-ui/kit/icons";
import { NumberPop } from "alto-ui/kit/number-pop";
import { Tip } from "alto-ui/kit/tip";
import { typedNumber } from "alto-ui/typed-number";
import { useState, type FormEvent } from "react";
import "./split.css";

const PEOPLE = ["Ana", "Bo", "Mei"];
const FIRST = [
  { id: 1, what: "Ferry", cost: 84, by: 0 },
  { id: 2, what: "Cabin, two nights", cost: 310, by: 1 },
  { id: 3, what: "Groceries", cost: 96, by: 2 },
  { id: 4, what: "Dinner by the harbor", cost: 128, by: 0 },
];
/** Commas that stand nowhere a number has them, as in 1,20.50 or 1,000,0 on its way to 1,000,000, are left out. */
const costOf = (text = "") => Number(typedNumber(text)) || Number(text.replaceAll(",", "")) || 0;
const money = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

export default function Split() {
  const [file, save] = useState({ costs: FIRST });
  const [said, setSaid] = useState("");
  /** The cost being typed, as it is typed: "12." is on its way to 12.50. */
  const [typing, setTyping] = useState<{ id: number; text: string }>();
  const { costs } = file;
  const set = (id: number, to: Partial<(typeof FIRST)[number]>) => save({ costs: costs.map((c) => (c.id === id ? { ...c, ...to } : c)) });

  const total = costs.reduce((sum, c) => sum + c.cost, 0);
  const paid = PEOPLE.map((_, i) => costs.reduce((sum, c) => sum + (c.by === i ? c.cost : 0), 0));
  const debts = settle(paid.map((p) => p - total / PEOPLE.length));

  const type = (id: number, text: string) => {
    if (!/^[\d,]{0,11}(\.\d{0,2})?$/.test(text)) return;
    setTyping({ id, text });
    set(id, { cost: costOf(text) });
  };
  /** "Taxi 24": the amount at its end is what it cost. */
  const add = (e: FormEvent) => {
    e.preventDefault();
    const [, what, cost] = /^(.*?)[\s$]*(?:(?<!\d|(?:^|[\d\s])[.,])([1-9]\d{0,2}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:[.,]\d{1,2})?))?\s*$/.exec(said.trim())!;
    if (!what && !cost) return;
    save({ costs: [...costs, { id: Math.max(0, ...costs.map((c) => c.id)) + 1, what: what || "Something", cost: costOf(cost), by: 0 }] });
    setSaid("");
  };

  return (
    <div className="split">
      <section aria-label="Costs">
        <h3>Cabin trip</h3>
        <ul>
          {costs.map(({ id, what, cost, by }) => (
            <li key={id}>
              <input aria-label="What it was" value={what} onChange={(e) => set(id, { what: e.target.value })} />
              <span className="split-by" role="radiogroup" aria-label={`Who paid for ${what}`}>
                {PEOPLE.map((name, i) => (
                  <Tip key={name} label={`${name} paid`}>
                    <button type="button" role="radio" aria-checked={by === i} aria-label={name} onClick={() => set(id, { by: i })}>
                      <Avatar name={name} size={24} />
                    </button>
                  </Tip>
                ))}
              </span>
              <label className="split-cost">
                $<input aria-label={`Cost of ${what}`} inputMode="decimal" value={typing?.id === id ? typing.text : cost ? money(cost).slice(1) : ""} placeholder="0" onChange={(e) => type(id, e.target.value)} onBlur={() => setTyping(undefined)} />
              </label>
              <IconButton icon={Cancel01Icon} size={16} label="Remove" onClick={() => save({ costs: costs.filter((c) => c.id !== id) })} />
            </li>
          ))}
        </ul>
        <form onSubmit={add}>
          <input aria-label="Add a cost" placeholder="Add a cost, like Taxi 24" value={said} onChange={(e) => setSaid(e.target.value)} />
        </form>
      </section>
      <aside>
        <p className="split-total">
          <NumberPop value={money(total)} />
          <small>{money(Math.round((total / PEOPLE.length) * 100) / 100)} each</small>
        </p>
        <ul className="split-paid">
          {PEOPLE.map((name, i) => (
            <li key={name}>
              <span>{name}</span>
              <i style={{ width: `${(paid[i]! / Math.max(...paid, 1)) * 100}%` }} />
              <NumberPop value={money(paid[i]!)} />
            </li>
          ))}
        </ul>
        <ul className="split-owes" aria-label="Who owes whom">
          {debts.length ? (
            debts.map(({ from, to, much }) => (
              <li key={`${from}${to}`}>
                <Avatar name={PEOPLE[from]!} size={24} />
                <Icon name={ArrowRight02Icon} size={16} />
                <Avatar name={PEOPLE[to]!} size={24} />
                <span>
                  {PEOPLE[from]} pays {PEOPLE[to]}
                </span>
                <NumberPop value={money(much)} />
              </li>
            ))
          ) : (
            <li>All even.</li>
          )}
        </ul>
      </aside>
    </div>
  );
}

/** The fewest payments that make everyone even: who owes the most pays who is owed the most, until nobody owes. */
function settle(balance: number[]) {
  const left = balance.map((b) => Math.round(b * 100));
  const debts: { from: number; to: number; much: number }[] = [];
  for (;;) {
    const from = left.indexOf(Math.min(...left));
    const to = left.indexOf(Math.max(...left));
    const much = Math.min(-left[from]!, left[to]!);
    if (much < 2) return debts;
    left[from]! += much;
    left[to]! -= much;
    debts.push({ from, to, much: much / 100 });
  }
}
