// Ask Alto over the components (assistant.ts): what to ask it first, and its "@", which names one of them.
import { ComponentIcon } from "@hugeicons/core-free-icons";
import { AskAlto, type Offers } from "alto-ui/ask-alto";
import { findByName } from "alto-ui/find";
import { AltoLogo } from "alto-ui/kit/logos";
import { SignMenu, type SignRow } from "alto-ui/kit/sign-menu";
import { useCallback, useState } from "react";
import type { Component } from "../shared/item";
import type { RegistryAssistant } from "./assistant";
import { ALL } from "./kit";

const ABOUT = {
  add: { about: "Ask about these components, or say which one to make. Type @ to name one.", placeholder: "Ask, or say what to make", starts: ["Make a price card", "Make an empty state with one button", "What is there for picking a date?"] },
  write: { about: "Say what to write or change in this component. Type @ to name another.", placeholder: "Ask, or say what to change", starts: ["Write it from its name", "Make it work in dark mode", "Make it work from the keyboard"] },
  read: { about: "Ask about these components. Type @ to name one.", placeholder: "Ask about these components", starts: ["What is there for picking a date?", "What asks before something is deleted?", "How do I install one?"] },
};
const TABS = ["All", "Team", "Alto"] as const;
const NONE: Component[] = [];

export function Ask({ assistant, mode, components = NONE }: { assistant: RegistryAssistant; mode: keyof typeof ABOUT; components?: Component[] }) {
  const useOffers = useCallback(
    (typed: string | undefined, first: SignRow[]): Offers => {
      const [tab, setTab] = useState<(typeof TABS)[number]>("All");
      const found = <T,>(all: readonly T[], name: (one: T) => string) => (typed ? findByName([...all], typed, name) : [...all]);
      const offers: SignRow[] =
        typed === undefined
          ? []
          : [
              ...first.filter((row) => row.label.toLowerCase().includes(typed)),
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
  return <AskAlto assistant={assistant} {...ABOUT[mode]} useOffers={useOffers} />;
}
