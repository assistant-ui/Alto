// The "@" menu at the caret, with the same keys as the "/" menu.
import type { Linkable, LiveWorkerProfile } from "@alto-os/sdk";
import { FolderLibraryIcon, UserAdd01Icon } from "@hugeicons/core-free-icons";
import { findByName } from "alto-ui/find";
import { Avatar, type AnyIcon } from "alto-ui/kit";
import { linkIcon, SignMenu } from "alto-ui/kit/sign-menu";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { PageMark } from "./glyphs";
import { linkOf } from "../shared/inline";
import { asShown, useHeldOrder } from "./page-list";
import type { Listed } from "./page-tree";

/** The tabs of the "@" menu, and the days it offers, by how far off they are. */
const TABS = ["All", "People", "Files", "Pages", "Apps", "Chats"] as const;
type Tab = (typeof TABS)[number];
/** What is outside Pages, which Alto asks the person about once. */
const OUTSIDE: readonly Tab[] = ["Files", "Apps", "Chats"];
const DAYS = [["Today", 0], ["Tomorrow", 1], ["Yesterday", -1]] as const;
const DAY = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });
/** A day ("2026-12-26") in the person's own way of writing one. */
export const sayDay = (day: string) => DAY.format(new Date(day));
/** The day here that is `off` days from now. */
const dayFrom = (off: number) => {
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + off)).toISOString().slice(0, 10);
};

/**
 * Where what the menu offers comes from. `file`: this page's own. `self`: this person. `listed`: their pages.
 * `linkable`: what is outside Pages, by name; `ask` in it, Alto hasn't asked the person yet, and `onLinkable(true)` does.
 */
type TagSources = {
  file: string;
  self: string;
  members?: LiveWorkerProfile[];
  onMembers: () => void;
  listed: { pages?: Listed[]; order?: Listed[]; failed?: string; reload: () => void };
  linkable?: { all?: Linkable[]; ask?: boolean; problem?: string };
  onLinkable: (ask: boolean) => void;
};
/** A row. "tag": `text`, which links to `href`. The others do something. */
export type Tag = { kind: "tag" | "share" | "names"; label: string; icon?: ReactNode | AnyIcon; about?: string; group: string; text?: string; href?: string };

/**
 * What the menu offers for what was `typed` after the "@" (undefined: it is closed), by the tab it is on: those
 * on the page by name, the person last (with nobody else to tag, a way to have them here), a few days, then their other
 * apps' files, their apps, their conversations in Chat, and their pages. All has the first few of each.
 */
export function useTags(typed: string | undefined, { file, self, members, onMembers, listed, linkable, onLinkable }: TagSources) {
  const [tab, setTab] = useState<Tab>("All");
  /** The tab it opens on next. */
  const opens = useRef<Tab>("All");
  const named = <T,>(all: readonly T[], name: (one: T) => string) => findByName(all, typed!, name);
  const outside = OUTSIDE.includes(tab);
  // Held while it is open, so the row the keys are on stays the same page as the list is read again.
  const order = useHeldOrder(listed, typed !== undefined);
  const offers: Tag[] = typed === undefined ? [] : [
    ...named((members ?? []).filter((m) => m.name), (m) => m.name!).sort((a, b) => Number(a.id === self) - Number(b.id === self)).map((m): Tag => ({ kind: "tag", label: m.name!, icon: <Avatar name={m.name} image={m.image} size={20} />, about: m.id === self ? "You" : m.role === "viewer" ? "View only" : "Can edit", group: "People", text: `@${m.name}`, href: `person:${m.id}` })),
    ...(members && !typed && !members.some((m) => m.name && m.id !== self) ? [{ kind: "share", label: "Share this page", icon: UserAdd01Icon, about: "To tag other people", group: "People" } satisfies Tag] : []),
    ...named(DAYS, ([name]) => name).map(([name, days]): Tag => {
      const day = dayFrom(days);
      return { kind: "tag", label: name, about: sayDay(day), group: "Dates", text: sayDay(day), href: `date:${day}` };
    }),
    ...(["file", "app", "chat"] as const).flatMap((kind) => named((linkable?.all ?? []).filter((x) => x.kind === kind), (x) => x.name)).map((x): Tag => ({
      kind: "tag",
      label: x.name,
      icon: x.app.icon ? <img src={x.app.icon} alt="" /> : linkIcon(x),
      group: x.kind === "file" ? "Files" : x.kind === "app" ? "Apps" : "Chats",
      text: x.name,
      href: linkOf(x.url),
    })),
    // Until the person was asked, what opening one of their tabs does.
    ...(linkable?.ask && (!typed || outside) ? [{ kind: "names", label: "Show your files, apps and chats", icon: FolderLibraryIcon, about: "Alto asks once", group: outside ? tab : "Files" } satisfies Tag] : []),
    ...named((asShown({ pages: listed.pages, order }) ?? []).filter((p) => !p.byName && p.file.actor !== file), (p) => p.title || "Untitled").map((p): Tag => ({ kind: "tag", label: p.title || "Untitled", icon: <PageMark icon={p.icon} />, group: "Pages", text: p.title || "Untitled", href: `page:${p.file.actor}` })),
  ];
  const few = typed ? 6 : 3;
  const found = tab === "All" ? offers.filter((o, i) => o.group === "People" || i - offers.findIndex((x) => x.group === o.group) < few) : offers.filter((o) => o.group === tab);
  /** Another tab. Opening one of what is outside Pages is what Alto's question is asked for. */
  const openTab = (to: Tab) => {
    setTab(to);
    if (OUTSIDE.includes(to) && !linkable?.all) onLinkable(true);
  };
  useEffect(() => {
    if (typed === undefined) return;
    setTab(opens.current);
    onMembers();
    listed.reload();
    onLinkable(OUTSIDE.includes(opens.current));
    opens.current = "All";
  }, [typed === undefined]);
  return {
    tab,
    openTab,
    /** Its next opening is on this tab. */
    start: (to: Tab) => void (opens.current = to),
    next: (by: number) => openTab(TABS[(TABS.indexOf(tab) + by + TABS.length) % TABS.length]!),
    /** What the "names" row does. */
    names: () => (outside ? onLinkable(true) : openTab("Files")),
    found,
    /** There is something to show: a tab may be empty while another isn't. */
    any: offers.length > 0,
    /** Its names are on their way: the menu waits for them. */
    waiting: typed !== undefined && (!members || (!listed.failed && (!listed.pages || listed.pages.some((p) => p.byName === "waiting"))) || !linkable),
    /** What a tab says for the rows it hasn't. */
    note: outside && linkable?.problem ? linkable.problem : found.length ? undefined : tab === "People" ? "Nobody on this page with that name" : outside && !linkable ? "Loading…" : `No ${tab.toLowerCase()} ${typed ? "with that name" : "yet"}`,
  };
}

/** The menu, its rows from `useTags`: only All has the sections' names. */
export const TagMenu = ({ tags, ...rest }: { tags: ReturnType<typeof useTags>; at: number; onAt: (row: number) => void; onPick: (row: Tag) => void; style: CSSProperties }) => (
  <SignMenu label="Tag a person, a day, a file, an app or a chat" tabs={TABS} tab={tags.tab} onTab={tags.openTab} note={tags.note} rows={tags.found} named={tags.tab === "All"} {...rest} />
);
