// Every piece rendered as a server does, with no browser there: a Next.js page renders them so before a browser has them.
// serve.ts runs this, before a landing (check.ts) and as the dashboard is built.
import type { ComponentType } from "react";
import { renderToString } from "react-dom/server";
import { WIDGETS } from "./src/widgets/list.ts";

/** The pieces that need the browser to render, and why. */
export const failed: string[] = [];
const widgets = import.meta.glob<ComponentType>("./src/widgets/*.tsx", { import: "default" });
const all = { ...import.meta.glob<ComponentType>("../kit/src/examples/*.tsx", { import: "default" }), ...Object.fromEntries(WIDGETS.map(([name]) => [name, widgets[`./src/widgets/${name}.tsx`]!])) };
for (const [file, load] of Object.entries(all)) {
  try {
    const Piece = await load();
    renderToString(<Piece />);
  } catch (e) {
    failed.push(`${file.split("/").at(-1)!.replace(".tsx", "")}: ${e instanceof Error ? e.message : e}`);
  }
}
