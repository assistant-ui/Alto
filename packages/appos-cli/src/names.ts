// A copy of assistant-ui/board packages/cli/src/names.ts at aa5bfb454d379ebe66a8223060b6eff14f273153: change it there, then pnpm -C packages/appos-cli sync:board.
/**
 * A new agent's name and look (AUI-447; the owner, Nov 27: "on launch of board agent it picks a random name and the
 * agent can rename itself if it want", "agents should get random icons and colors so they are easier to distinguish"):
 * a session agent's first registration picks a friendly name no other agent of its owner's has, and an icon and a colour
 * apart from theirs where one is left. The board keeps them on its record (`Agent.icon`, `Agent.color`), so every page
 * draws it the same; `board rename '<name>'` changes the name. A named agent keeps its name, and the board gives it the
 * look its id gives. The icons and colours are the board's own lists (board-engine agent-look.ts; the tests check they
 * match): a page draws one it doesn't know as its id's.
 */
import type { Agent } from "./protocol.ts";

export const AGENT_ICONS = ["bird", "cat", "dog", "fish", "rabbit", "squirrel", "turtle", "snail", "leaf", "flower", "mountain", "rocket"] as const;
export const AGENT_COLORS = ["rose", "orange", "amber", "green", "teal", "sky", "indigo", "pink"] as const;

/** Plain one-word names, none an animal (an icon may be one) or a colour (its mark has one). */
export const AGENT_NAMES = [
  "Maple", "Cedar", "Willow", "Juniper", "Aspen", "Birch", "Hazel", "Rowan", "Alder", "Linden", "Laurel", "Sage",
  "Fern", "Clover", "Heather", "Iris", "Poppy", "Daisy", "Tulip", "Lotus", "Ivy", "Moss", "Reed", "River",
  "Brook", "Harbor", "Meadow", "Summit", "Ridge", "Canyon", "Comet", "Nova", "Orbit", "Pebble", "Flint", "Slate",
  "Ember", "Frost", "Breeze", "Echo", "Quartz", "Jasper", "Atlas", "Pixel", "Basil", "Thyme", "Cove", "Dune",
] as const;

export type Look = { name: string; icon: string; color: string };

/**
 * A name and look at random, apart from `taken` (the owner's other agents): a name none of them has (none left: two
 * words), an icon and a colour none of them has where one is left. `random`: a number in [0, 1).
 */
export function pickLook(taken: readonly Pick<Agent, "name" | "icon" | "color">[], random: () => number = Math.random): Look {
  const at = <T>(all: readonly T[]) => all[Math.floor(random() * all.length)]!;
  const pick = <T>(all: readonly T[], used: (x: T) => boolean) => {
    const free = all.filter((x) => !used(x));
    return at(free.length ? free : all);
  };
  const names = new Set(taken.map((t) => t.name.trim().toLowerCase()));
  const one = AGENT_NAMES.filter((n) => !names.has(n.toLowerCase()));
  let name = one.length ? at(one) : `${at(AGENT_NAMES)} ${at(AGENT_NAMES)}`;
  for (let i = 0; !one.length && names.has(name.toLowerCase()) && i < 50; i++) name = `${at(AGENT_NAMES)} ${at(AGENT_NAMES)}`;
  return {
    name,
    icon: pick(AGENT_ICONS, (x) => taken.some((t) => t.icon === x)),
    color: pick(AGENT_COLORS, (x) => taken.some((t) => t.color === x)),
  };
}
