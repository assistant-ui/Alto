// The tokens as kit.css has them, light and dark, with the values of those it takes from shared.css, and the sizes design.md sets.
import css from "../../../packages/ui/src/kit/kit.css?raw";
import shared from "../../../packages/ui/src/kit/shared.css?raw";
import { CopyButton } from "alto-ui/kit/copy-button";

const tokens = (block: string) => [...block.matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)].map((m) => [m[1]!, m[2]!] as const);
const blocks = (sheet: string) => /:root[^{]*\{([\s\S]*?)\n\}[\s\S]*?prefers-color-scheme: dark\) \{\s*:root[^{]*\{([\s\S]*?)\n {2}\}/.exec(sheet) ?? [];
const [, KIT_LIGHT = "", KIT_DARK = ""] = blocks(css);
const [, SHARED_LIGHT = "", SHARED_DARK = ""] = blocks(shared);
/** Each of kit.css's tokens as its value: a `var(--kit-…)` as shared.css has it. */
const values = (kit: string, kits: string) => {
  const from = new Map(tokens(kits));
  return new Map(tokens(kit).map(([name, value]) => [name, value.replace(/^var\((--kit-[\w-]+)\)$/, (whole, of: string) => from.get(of) ?? whole)]));
};
const light = values(KIT_LIGHT, SHARED_LIGHT);
const dark = values(KIT_LIGHT + KIT_DARK, SHARED_LIGHT + SHARED_DARK);
const names = [...light.keys()];

const COLORS: [title: string, names: string[]][] = [
  ["Surfaces", ["--ground", "--surface", "--glass", "--hover", "--press", "--track"]],
  ["Ink and lines", ["--ink", "--ink-2", "--ink-3", "--ink-4", "--icon", "--line", "--line-2"]],
  ["Main button", ["--solid", "--on-solid"]],
];
const grouped = new Set(COLORS.flatMap(([, of]) => of));
const rest = names.filter((n) => light.get(n)!.startsWith("#") && !grouped.has(n));
COLORS.push(["Selected, on and wrong", rest]);

const Swatch = ({ color, on }: { color: string; on: string }) => (
  <span className="token" style={{ background: on }}>
    <span style={{ background: color }} />
  </span>
);

const TYPE: [size: number, line: number, weight: number, use: string][] = [
  [15, 20, 500, "A dialog's question"],
  [14, 20, 500, "A panel's name"],
  [14, 20, 400, "Messages and text meant for reading"],
  [13, 18, 400, "Everything else: controls, menus, rows"],
  [12, 16, 400, "Labels over fields, small print"],
];
const CORNERS: [px: number, use: string][] = [[10, "Field"], [14, "Message"], [16, "Panel, card"], [18, "Menu"], [20, "Dialog"], [999, "Button, pill"]];
const GAPS: [px: number, use: string][] = [[2, "Inside a pill"], [6, "Between pills"], [8, "Things that belong together"], [12, "Inside a card"], [32, "Between groups"]];
const MOTION: [ms: number, use: string][] = [[80, "Hover, and a popup leaving"], [150, "A popup coming in, a toast leaving"], [220, "Something opening or closing in place"], [250, "A toast coming in"], [300, "A panel sliding in"]];

export function Foundations() {
  return (
    <div className="grid is-roomy">
      {COLORS.map(([title, of]) => (
        <section key={title} className="cell">
          <h2>{title}</h2>
          <ul className="rows">
            {of.map((name) => (
              <li key={name} className="row">
                <Swatch color={light.get(name)!} on={light.get("--ground")!} />
                <Swatch color={dark.get(name)!} on={dark.get("--ground")!} />
                <code>{name}</code>
                <span className="row-end">
                  {light.get(name)} · {dark.get(name)}
                </span>
                <CopyButton text={`var(${name})`} label={`Copy ${name}`} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      <section className="cell">
        <h2>Type</h2>
        <p className="about">Geist, in two weights: 400 and 500, and Geist Mono for code. Rank by place and ink, not by size.</p>
        <ul className="rows">
          {TYPE.map(([size, line, weight, use]) => (
            <li key={use} className="row is-type">
              <span style={{ flex: 1, font: `${weight} ${size}px/${line}px var(--font)` }}>{use}</span>
              <span className="row-end">
                {size} / {line}, {weight}
              </span>
            </li>
          ))}
          <li className="row is-type">
            <span style={{ flex: 1, font: "400 13px/18px var(--mono)" }}>Code: const trip = "Lisbon"</span>
            <span className="row-end">13 / 18, Geist Mono</span>
          </li>
        </ul>
      </section>
      <section className="cell">
        <h2>Highlight</h2>
        <p className="about">What a person selects with the pointer turns light blue, in light and dark. Try it on these words.</p>
        <div className="highlight">
          <p>
            Five days in Lisbon, <mark>four friends and one flat</mark> near the river.
          </p>
          <span className="row-end">
            <code>--select</code> {light.get("--select")} · {dark.get("--select")}
          </span>
        </div>
      </section>
      <section className="cell">
        <h2>Corners</h2>
        <p className="about">Corners share a center: what lies inside has its corner less the gap. A menu's 18 less 6 is a row's 12.</p>
        <ul className="tiles">
          {CORNERS.map(([px, use]) => (
            <li key={use}>
              <span className="tile" style={{ borderRadius: px }} />
              {use}
              <small>{px === 999 ? "Round" : `${px}px`}</small>
            </li>
          ))}
        </ul>
      </section>
      <section className="cell">
        <h2>Shadows</h2>
        <p className="about">Only on what floats.</p>
        <ul className="tiles">
          {names.filter((n) => n.startsWith("--shadow-")).map((name) => (
            <li key={name}>
              <span className="tile" style={{ borderRadius: 16, boxShadow: `var(${name})` }} />
              <code>{name.slice(2)}</code>
            </li>
          ))}
        </ul>
      </section>
      <section className="cell">
        <h2>Space</h2>
        <p className="about">A control is 28px high in a 32px pill, or a 32px field.</p>
        <ul className="rows">
          {GAPS.map(([px, use]) => (
            <li key={px} className="row">
              <span className="gap">
                <span style={{ width: px }} />
              </span>
              <span style={{ flex: 1 }}>{use}</span>
              <span className="row-end">{px}px</span>
            </li>
          ))}
        </ul>
      </section>
      <section className="cell">
        <h2>Motion</h2>
        <p className="about">Nothing moves by itself, and what a press brings in goes out the same way. Point at a row to see it.</p>
        <ul className="rows">
          {MOTION.map(([ms, use]) => (
            <li key={ms} className="row is-motion" tabIndex={0}>
              <span className="track">
                <span style={{ transitionDuration: `${ms}ms` }} />
              </span>
              <span style={{ flex: 1 }}>{use}</span>
              <span className="row-end">{ms}ms</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
