// The assistant over the components: Alto's own, where it works here (alto-ui/alto-eyes), else Registry's, with what its field says and its "@", which names one of them.
import { ComponentIcon } from "@hugeicons/core-free-icons";
import { AltoEyes, useAltoReady } from "alto-ui/alto-eyes";
import { AskAlto, type Offers } from "alto-ui/ask-alto";
import { isBusy, useAssistant } from "alto-ui/assistant";
import { mayRestart } from "alto-ui/restart";
import { findByName, nameMatch } from "alto-ui/find";
import { AltoLogo } from "alto-ui/kit/logos";
import { SignMenu, type SignRow } from "alto-ui/kit/sign-menu";
import { useCallback, useState } from "react";
import type { Component } from "../shared/item";
import type { RegistryAssistant } from "./assistant";
import type { Mode } from "./offer";
import { ALL } from "./kit";

/** What the field says, by what the person can do here. */
const FOR: Record<Mode, string> = { add: "Work with these components", write: "Work with this component", read: "Ask about these components" };
const TABS = ["All", "Team", "Alto"] as const;
const NONE: Component[] = [];

export function Ask({ assistant, mode, components = NONE }: { assistant: RegistryAssistant; mode: Mode; components?: Component[] }) {
  const useOffers = useCallback(
    (typed: string | undefined, first: SignRow[]): Offers => {
      const [tab, setTab] = useState<(typeof TABS)[number]>("All");
      const found = <T,>(all: readonly T[], name: (one: T) => string) => (typed ? findByName([...all], typed, name) : [...all]);
      const offers: SignRow[] =
        typed === undefined
          ? []
          : [
              ...first.filter((row) => nameMatch(row.label, typed) !== undefined),
              ...found(components, (c) => c.title).map((c) => ({ kind: "component", label: c.title, icon: ComponentIcon, group: "Team", href: c.id })),
              ...found(ALL, ([, title]) => title).map(([name, title]) => ({ kind: "component", label: title, icon: AltoLogo, group: "Alto", href: name })),
            ];
      const rows = tab === "All" ? offers.filter((o, i) => i - offers.findIndex((x) => x.group === o.group) < 6) : offers.filter((o) => o.group === tab);
      return {
        rows,
        tab,
        next: (by) => setTab(TABS[(TABS.indexOf(tab) + by + TABS.length) % TABS.length]!),
        any: offers.length > 0,
        menu: (at) => <SignMenu label="Name a component" tabs={TABS} tab={tab} onTab={setTab} rows={rows} named={tab === "All"} note={rows.length ? undefined : typed ? "No component with that name" : "Nothing added yet"} {...at} />,
        pick: ({ label }) => ({ words: `@${label} ` }),
      };
    },
    [components],
  );
  const ready = useAltoReady();
  // What Registry's own is writing goes to its end.
  const busy = useAssistant(assistant, (a) => a.turns.some(isBusy));
  if (ready && !busy) return <AltoEyes />;
  return <AskAlto assistant={assistant} placeholder={FOR[mode]} useOffers={useOffers} mayRestart={mayRestart} />;
}
