// Alto's own components: every piece of the kit, live, and the widgets made of them (widgets/). The kit's pieces and how
// all of them are shown are Kit's (apps/kit); what their commands fetch is made from the same files (../registry.ts).
import { copyText } from "alto-ui/clipboard";
import { findByName } from "alto-ui/find";
import { useLayoutEffect } from "react";
import { Body, Grid } from "../../kit/src/components";
import { COMPONENTS, DATA, MOTION } from "../../kit/shared/pieces";
import { Behind, OrbCopy } from "./behind";
import { ADD, Command } from "./command";
import { Full, openFull, useFull } from "./full";
import { useGlass } from "./glass";
import { HOME } from "./home";
import { DRAWN, WIDGETS } from "./widgets";

export const ALL = [...COMPONENTS, ...MOTION, ...DATA, ...WIDGETS];

const install = (piece: string) => <Command start={ADD + HOME} end={`/${piece}.json`} onCopy={() => copyText(`${ADD}${HOME}/${piece}.json`).then(() => true, () => false)} />;

/** The one of them that is open over the whole page (full.tsx). */
export function KitFull() {
  const { id, ...full } = useFull();
  const glass = useGlass();
  const [file, name, about, stage] = ALL.find(([file]) => file === id) ?? [];
  if (!file) return null;
  return (
    <Full key={file} id={file} name={name!} about={about!} {...full} foot={install(file)}>
      {(view) => <Body file={file} stage={stage} view={view} behind={glass && <OrbCopy />} own={DRAWN} />}
    </Full>
  );
}

/** Those the words typed find, or all. `quiet`: says nothing where it finds none, as something else was found. */
export function Kit({ query, quiet }: { query: string; quiet: boolean }) {
  const glass = useGlass();
  // What is found starts at the top, and so does everything once the search is cleared.
  useLayoutEffect(() => void document.querySelector("main.page")!.scrollTo(0, 0), [query.trim()]);
  const found = query.trim() ? findByName(ALL, query, ([, name]) => name) : ALL;
  if (!found.length) return quiet ? null : <p className="registry-none">Nothing is called “{query.trim()}”.</p>;
  return (
    <>
      <h2 className="about lead">
        From Alto. Run a component’s command in a React project, and its code is yours, in <code>components/alto</code>.
      </h2>
      {glass && <Behind />}
      <Grid pieces={found} own={DRAWN} onName={openFull} behind={glass && <OrbCopy />} foot={install} />
    </>
  );
}
