// The "@" of a new tab's field, as in Chat's box: a file, an app or a conversation, picked in the same menu, is
// a tag in the words, and goes to Chat with them.
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { Float, menuKey, useAt } from "alto-ui/kit/sign-menu";
import { editOf, moved, type TagBox } from "alto-ui/kit/tag-field";
import { LinkMenu, nameFor, tagged, tagOf, useLinks, withTag, type LinkRow, type Named } from "../../../../../apps/chat/src/linking";
import { linksFor } from "../../files/app-scope";
import { CHAT_ENTRY } from "../../apps/catalog/public-apps";

/** The kit's menu on the shell's page: its glass, and the names its stylesheet has for the kit's colors. */
const look =
  "tw contents [--ink-2:var(--kit-ink-2)] [--ink-3:var(--kit-ink-3)] [--ease:var(--kit-ease)] [&_.menu]:flex [&_.menu]:flex-col [&_.menu]:rounded-(--kit-menu-radius) [&_.menu]:bg-(color:--kit-glass) [&_.menu]:shadow-kit-menu [&_.menu]:[-webkit-backdrop-filter:var(--kit-menu-blur)] [&_.menu]:[backdrop-filter:var(--kit-menu-blur)] [&_.menu]:text-ink [&_.menu]:text-start";

/** `on`: the words are for Chat, so things can be linked in them. */
export function useNewTabLinks(field: RefObject<TagBox | null>, words: string, onWords: (words: string) => void, on: boolean) {
  const sign = useAt(field, words, onWords);
  // Read ahead, so the menu is there at once the first time.
  const ahead = useRef<Promise<Awaited<ReturnType<typeof linksFor>>>>(undefined);
  useEffect(() => {
    if (!on) return;
    ahead.current = linksFor(CHAT_ENTRY.id);
    ahead.current.catch(() => {});
  }, [on]);
  const load = () => {
    const first = ahead.current ?? linksFor(CHAT_ENTRY.id);
    ahead.current = undefined;
    return first;
  };
  const links = useLinks(on ? sign.query?.trim().toLowerCase() : undefined, load);
  const [row, setRow] = useState(0);
  const at = Math.min(row, links.rows.length - 1);
  useEffect(() => setRow(0), [sign.query, links.tab]);
  const open = on && sign.query !== undefined;
  const offered = links.any || links.waiting;
  /** All that was linked here, one of a name, also what has no tag in the words any more: an undo brings that back. `words`: those the tags are placed in. */
  const [linked, setLinked] = useState<{ words: string; named: Named[] }>({ words, named: [] });
  const { named } = linked;
  // Changed by something else than the field: dictation, say.
  if (linked.words !== words) setLinked({ words, named: moved(named, editOf(linked.words, words)) });
  const pick = ({ label, link }: LinkRow) => {
    if (!link) return;
    const name = nameFor(label, link, sign.rest, named);
    sign.put(`${name} `, (edit) => setLinked({ words: `${words.slice(0, edit.from)}${name} ${words.slice(edit.to)}`, named: withTag(named, { name, link }, edit) }));
  };
  return {
    tags: named.map(tagOf),
    /** What has a tag in the field. */
    used: () => tagged(field.current!, named),
    typed: (el: TagBox, typed: string | null) => {
      setLinked({ words: el.value, named: el.placed(named) });
      sign.typed(el, offered, typed);
    },
    selected: sign.selected,
    toggle: () => sign.toggle(offered),
    /** Whether the key was the menu's. */
    key: (e: KeyboardEvent) => open && links.any && menuKey(e, { rows: links.rows, at, onAt: setRow, onPick: pick, onTab: links.next, onClose: sign.close }),
    /** Under the field, over the page, in a box that is `relative`. */
    menu: (
      <div className={look}>
        <Float show={open && links.any}>{() => <LinkMenu links={links} at={at} onAt={setRow} onPick={pick} style={{ position: "absolute", top: "calc(100% + 8px)", left: 0, width: "min(100%, 400px)", maxHeight: 360 }} />}</Float>
      </div>
    ),
  };
}
