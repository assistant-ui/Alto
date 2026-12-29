// Home's backgrounds (src/lib/theme.ts), to pick one, in Customize (shell/panels/more-panel.tsx): one row of them in the
// kit's Carousel. Each is its colours, still, in the theme's look, over its name: a radio, so the arrow keys move the
// choice, and it shows at once.
import { useSyncExternalStore, type KeyboardEvent } from "react";
import { Carousel } from "alto-ui/kit/carousel";
import { bgColors, bgGradient } from "alto-ui/kit/bg-colors";
import { BACKGROUNDS, background, onThemeChanged, setBackground, shellScheme } from "../../lib/theme";

/** `group`: the name its radios share, one to a group. A thin ring is around the picked one, and a fainter one around the one under the pointer. */
function BackgroundChoice({ choice, group }: { choice: (typeof BACKGROUNDS)[number]; group: string }) {
  const picked = useSyncExternalStore(onThemeChanged, background) === choice.value;
  const dark = useSyncExternalStore(onThemeChanged, shellScheme) === "dark";
  return (
    <label className="group relative grid gap-1.5 text-muted-foreground text-ui leading-ui text-center cursor-pointer has-checked:text-ink">
      <input type="radio" className="absolute opacity-0 pointer-events-none" name={group} checked={picked} onChange={() => setBackground(choice.value)} />
      <span
        className="bg-background aspect-[16/10] rounded-md [--edge:var(--border)] [box-shadow:0_0_0_1px_var(--edge)] [transition:box-shadow_80ms_ease-out] group-[:is(:hover,:has(:focus-visible))]:[--edge:color-mix(in_srgb,var(--kit-ink-3)_60%,transparent)] group-has-checked:[--edge:var(--kit-ink-3)]!"
        style={choice.value === "none" ? undefined : { background: bgGradient(bgColors(choice.value, dark)) }}
      />
      {choice.label}
    </label>
  );
}

/** How many are in sight at a time. */
const SHOWN = 3;

/** All of them, opening at the one picked. `labelledBy`: the id of their heading, which names their group too. */
export function Backgrounds({ labelledBy }: { labelledBy: string }) {
  // The ones out of sight are inert, where the browser's own arrow keys don't go.
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step || !(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    const radios = [...e.currentTarget.querySelectorAll<HTMLInputElement>("input")];
    const next = (radios.indexOf(e.target) + step + radios.length) % radios.length;
    // First out of this one, on which the carousel makes what is out of sight inert again.
    e.target.blur();
    radios[next]!.closest("[inert]")?.removeAttribute("inert");
    // It comes into sight with the focus.
    radios[next]!.focus();
    setBackground(BACKGROUNDS[next]!.value);
  };
  return (
    // The ring around a picture is outside it: the row leaves it that room. The kit's buttons are without the shell's own look of one, a pill.
    <div role="radiogroup" aria-labelledby={labelledBy} onKeyDown={onKeyDown} className="[--ink-4:var(--kit-ink-4)] [&_.carousel-view]:p-px [&_.carousel-view]:rounded-md! [&_.ib]:p-0 [&_.ib]:border-0 [&_.ib]:bg-transparent [&_.ib]:text-ink-secondary">
      <Carousel label="Backgrounds" show={SHOWN} start={BACKGROUNDS.findIndex((b) => b.value === background())}>
        {BACKGROUNDS.map((b) => (
          <BackgroundChoice key={b.value} choice={b} group={labelledBy} />
        ))}
      </Carousel>
    </div>
  );
}
