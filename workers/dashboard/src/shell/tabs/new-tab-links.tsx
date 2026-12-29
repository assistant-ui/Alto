// The "@" of a new tab's field (new-tab-pane.tsx), as in Chat's box: a file, an app or a conversation, picked in the same menu, is
// a tag in the words, and goes to Chat with them (agents/assistant/told.ts).
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { Float, menuKey, useAt } from "alto-ui/kit/sign-menu";
import { byTags, type TagBox } from "alto-ui/kit/tag-field";
import { LinkMenu, nameFor, tagOf, useLinks, type LinkRow, type Named } from "../../../../../apps/chat/src/linking";
import { linksFor } from "../../files/app-scope";
import { CHAT_ENTRY } from "../../lib/public-apps";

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
  useEffect(() => {
    if (open && !links.any && !links.waiting) sign.close();
  });
  /** All that was linked here, one of a name, also what the words name no more: an undo brings that back. */
  const [named, setNamed] = useState<Named[]>([]);
  const pick = ({ label, link }: LinkRow) => {
    if (!link) return;
    const name = nameFor(label, link, sign.rest, named);
    setNamed([{ name, link }, ...named.filter((n) => n.name !== name)]);
    sign.put(`${name} `);
  };
  return {
    tags: named.map(tagOf),
    /** What the words name. */
    used: () => {
      const there = byTags(words, named);
      return named.filter((n) => there.includes(n));
    },
    typed: sign.typed,
    selected: sign.selected,
    toggle: sign.toggle,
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
