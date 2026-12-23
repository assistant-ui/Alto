// Every free Hugeicons icon, to find and copy. They are a few megabytes, so they come when this page is opened.
import { Search01Icon } from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { copyText } from "alto-ui/clipboard";
import { Icon, Tip } from "alto-ui/kit";
import { useDeferredValue, useEffect, useState } from "react";

/** What people call the things Hugeicons names otherwise. */
const ALSO: Record<string, string> = { trash: "delete", remove: "delete", close: "cancel", x: "cancel", check: "tick", plus: "add", gear: "settings", cog: "settings", people: "user", person: "user", photo: "image", picture: "image", heart: "favourite", bell: "notification", pen: "edit", pencil: "edit", money: "dollar", map: "maps", email: "mail" };
const MOST = 240;

export function Icons({ say }: { say: (text: string, problem?: boolean) => void }) {
  const [all, setAll] = useState<[name: string, icon: IconSvgElement, words: string][]>();
  const [text, setText] = useState("");
  const query = useDeferredValue(text);
  const load = () =>
    // Built, the query makes it a module of its own: the page's own icons come from the same one, which would put all of
    // them in what loads first.
    (import.meta.env.DEV ? import("@hugeicons/core-free-icons") : import("@hugeicons/core-free-icons?all")).then(
      (set) => {
        const seen = new Set<unknown>();
        // Some have a second name for the same drawing.
        setAll(Object.entries(set).filter(([name, icon]) => name.endsWith("Icon") && Array.isArray(icon) && !seen.has(icon) && seen.add(icon)).map(([name, icon]) => [name, icon as IconSvgElement, name.slice(0, -4).replace(/([a-z])([A-Z0-9])/g, "$1 $2").toLowerCase()]));
      },
      () => say("The icons didn't load. Check your connection, then open this page again.", true),
    );
  useEffect(() => void load(), []);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = all?.filter(([, , has]) => words.every((w) => has.includes(w) || (ALSO[w] && has.includes(ALSO[w]))));
  return (
    <>
      <label className="field find">
        <Icon name={Search01Icon} />
        <input aria-label="Search icons" placeholder="Search icons" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {!found ? (
        <div className="icons-wait" role="status">
          <span className="spin" />
          <span className="sr-only">Loading the icons</span>
        </div>
      ) : (
        <>
          <p className="about" role="status">
            {!found.length ? `No icon is called "${query.trim()}". Try another word.` : found.length > MOST ? `${found.length.toLocaleString("en")} icons. The first ${MOST} are here: search for the rest.` : `${found.length} ${found.length === 1 ? "icon" : "icons"}. Press one to copy its import.`}
          </p>
          <ul className="icons">
            {found.slice(0, MOST).map(([name, icon]) => (
              <li key={name}>
                <Tip label={name}>
                  <button type="button" aria-label={name} onClick={() => void copyText(`import { ${name} } from "@hugeicons/core-free-icons";`).then(() => say(`Copied the import of ${name}.`), () => say(`Couldn't copy. Its name is ${name}.`, true))}>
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
