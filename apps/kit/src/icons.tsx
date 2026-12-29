// Every free Hugeicons icon and every brand's mark, to find and copy. They are a few megabytes, so they come when this page is opened.
import { Search01Icon } from "@hugeicons/core-free-icons";
import { copyText } from "alto-ui/clipboard";
import { Icon, Segments, Tip } from "alto-ui/kit";
import type { AnyIcon } from "alto-ui/kit/icons";
import { useDeferredValue, useEffect, useState } from "react";

/** What people call the things Hugeicons names otherwise. */
const ALSO: Record<string, string> = { trash: "delete", remove: "delete", close: "cancel", x: "cancel", check: "tick", plus: "add", gear: "settings", cog: "settings", people: "user", person: "user", photo: "image", picture: "image", heart: "favourite", bell: "notification", pen: "edit", pencil: "edit", money: "dollar", map: "maps", email: "mail" };
const MOST = 240;
type Kind = "icons" | "brands";
type Found = [name: string, icon: AnyIcon, words: string];
const FROM: Record<Kind, string> = { icons: "@hugeicons/core-free-icons", brands: "alto-ui/kit/logos" };
/** "GoogleDriveLogo", as people type it. */
const wordsOf = (name: string) => name.replace(/(Icon|Logo)$/, "").replace(/([a-z])([A-Z0-9])/g, "$1 $2").toLowerCase();

export function Icons({ say }: { say: (text: string, problem?: boolean) => void }) {
  const [sets, setSets] = useState<Record<Kind, Found[]>>();
  const [kind, setKind] = useState<Kind>("icons");
  const [text, setText] = useState("");
  const query = useDeferredValue(text);
  const load = () =>
    // Built, the query makes it a module of its own: the page's own icons come from the same one, which would put all of
    // them in what loads first.
    Promise.all([import.meta.env.DEV ? import("@hugeicons/core-free-icons") : import("@hugeicons/core-free-icons?all"), import("alto-ui/kit/logos")]).then(
      ([set, logos]) => {
        const seen = new Set<unknown>();
        // Some have a second name for the same drawing.
        const icons = Object.entries(set).filter(([name, icon]) => name.endsWith("Icon") && Array.isArray(icon) && !seen.has(icon) && seen.add(icon));
        setSets({ icons: icons.map(([name, icon]) => [name, icon as AnyIcon, wordsOf(name)]), brands: Object.entries(logos).map(([name, logo]) => [name, logo, wordsOf(name)]) });
      },
      () => say("The icons didn't load. Check your connection, then open this page again.", true),
    );
  useEffect(() => void load(), []);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const one = kind === "icons" ? "icon" : "brand";
  const found = sets?.[kind].filter(([, , has]) => words.every((w) => has.includes(w) || (ALSO[w] && has.includes(ALSO[w]))));
  return (
    <>
      <div className="find-bar">
        <label className="field find">
          <Icon name={Search01Icon} />
          <input aria-label={`Search ${kind}`} placeholder={`Search ${kind}`} autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <Segments label="Which" value={kind} options={[{ value: "icons", label: "Icons" }, { value: "brands", label: "Brands" }]} onChange={setKind} />
      </div>
      {!found ? (
        <div className="icons-wait" role="status">
          <span className="spin" />
          <span className="sr-only">Loading the icons</span>
        </div>
      ) : (
        <>
          <p className="about" role="status">
            {!found.length ? `No ${one} is called "${query.trim()}". Try another word.` : found.length > MOST ? `${found.length.toLocaleString("en")} ${kind}. The first ${MOST} are here: search for the rest.` : `${found.length} ${found.length === 1 ? one : kind}. Press one to copy its import.`}
          </p>
          <ul className="icons">
            {found.slice(0, MOST).map(([name, icon]) => (
              <li key={name}>
                <Tip label={name}>
                  <button type="button" aria-label={name} onClick={() => void copyText(`import { ${name} } from "${FROM[kind]}";`).then(() => say(`Copied the import of ${name}.`), () => say(`Couldn't copy. Its name is ${name}.`, true))}>
                    <Icon name={icon} size={20} />
                  </button>
                </Tip>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
